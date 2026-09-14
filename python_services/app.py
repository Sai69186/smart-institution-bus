"""
app.py  — Campus Transit AI Python Microservice  (v4 — improved predictions)
Port 5001.

Endpoints:
  POST /predict/boarding    — predict boarding time (ML models)
  POST /predict/batch       — predict boarding time for a batch of stops
  POST /optimize/route      — optimize stop sequence (any institution)
  POST /optimize/audit      — before/after distance comparison
  GET  /models/stats        — model accuracy stats (MAE, MAPE, R²)
  POST /models/retrain      — retrain all prediction models
  GET  /health              — health check
"""
import os, time, joblib, traceback, math, datetime
import numpy as np
from flask import Flask, request, jsonify
from flask_cors import CORS

from models.route_optimizer import (
    nearest_neighbor_2opt,
    dijkstra,
    astar,
    genetic_algorithm,
    rl_qlearning,
    audit_route,
    haversine_km,
)

app  = Flask(__name__)
CORS(app)

MODELS_DIR = os.path.join(os.path.dirname(__file__), 'models')

# ── Lazy-load ML models ───────────────────────────────────────────────────────
_cache = {}

def load_models():
    if _cache:
        return _cache
    try:
        _cache['xgboost']  = joblib.load(os.path.join(MODELS_DIR, 'xgboost_model.pkl'))
        _cache['gb']       = joblib.load(os.path.join(MODELS_DIR, 'gb_model.pkl'))
        _cache['encoders'] = joblib.load(os.path.join(MODELS_DIR, 'encoders.pkl'))
        _cache['stats']    = joblib.load(os.path.join(MODELS_DIR, 'model_stats.pkl'))
        _cache['scaler_X'] = joblib.load(os.path.join(MODELS_DIR, 'lstm_scaler_X.pkl'))
        _cache['scaler_y'] = joblib.load(os.path.join(MODELS_DIR, 'lstm_scaler_y.pkl'))

        # Random Forest is large (297MB) — load only if present
        rf_path = os.path.join(MODELS_DIR, 'rf_model.pkl')
        _cache['rf'] = joblib.load(rf_path) if os.path.exists(rf_path) else None

        opt_stats_path = os.path.join(MODELS_DIR, 'optimization_stats.pkl')
        if os.path.exists(opt_stats_path):
            _cache['optimization_stats'] = joblib.load(opt_stats_path)

        stop_coords_path = os.path.join(MODELS_DIR, 'stop_coords_lookup.pkl')
        if os.path.exists(stop_coords_path):
            _cache['stop_coords_lookup'] = joblib.load(stop_coords_path)

        try:
            from tensorflow.keras.models import load_model as keras_load
            lstm_path = os.path.join(MODELS_DIR, 'lstm_model.keras')
            _cache['lstm'] = keras_load(lstm_path) if os.path.exists(lstm_path) else None
        except ImportError:
            _cache['lstm'] = None
        print('✅ ML models loaded.')
    except FileNotFoundError as e:
        print(f'⚠  Models not trained yet: {e}')
    return _cache


# ── Feature engineering ───────────────────────────────────────────────────────
def encode_features(data: dict, encoders: dict) -> tuple:
    """
    Returns (feature_vector: list, feature_names: list, dist_km: float)

    Feature set (v4):
      Base (always):
        0  stop_enc              — label-encoded stop name
        1  dist_km               — haversine bus→stop (km)
        2  weather_enc           — encoded weather condition
        3  academic_enc          — encoded academic period
        4  day_enc               — encoded day of week
        5  speed_kmh             — current bus speed
        6  occupancy             — current passenger count
        7  hour_sin              — cyclic hour-of-day sin component
        8  hour_cos              — cyclic hour-of-day cos component
        9  temperature_c         — ambient temperature
        10 cumulative_dist_km    — distance already traveled on route
        11 stop_time_min         — typical dwell time at this stop

      Optional (present only if they were used during training):
        traffic_level_enc, peak_hour, road_type_enc, delay_min, historical_adj
    """
    optional_path     = os.path.join(MODELS_DIR, 'optional_features.pkl')
    optional_features = joblib.load(optional_path) if os.path.exists(optional_path) else []

    stop     = data.get('stop', 'Vadlamudi Bus Stand')
    weather  = data.get('weather', 'Sunny')
    academic = data.get('academic_period', 'Regular Semester')
    day      = data.get('day_of_week', 'Monday')
    speed    = float(data.get('speed_kmh', 30))
    occ      = int(data.get('occupancy', 20))

    # Normalise weather synonyms
    WEATHER_NORM = {
        'Cloudy': 'Sunny', 'Clear': 'Sunny', 'Hot': 'Sunny', 'Overcast': 'Sunny',
        'Rainy': 'Rainy', 'Rain': 'Rainy', 'Wet': 'Rainy',
        'Foggy': 'Foggy', 'Fog': 'Foggy', 'Mist': 'Foggy', 'Sunny': 'Sunny',
    }
    weather = WEATHER_NORM.get(weather, 'Sunny')

    # ── Distance (haversine if GPS available, else fallback) ─────────────────
    bus_lat  = data.get('bus_lat')
    bus_lng  = data.get('bus_lng')
    stop_lat = data.get('stop_lat')
    stop_lng = data.get('stop_lng')

    if bus_lat is not None and bus_lng is not None and stop_lat is not None and stop_lng is not None:
        dist_km = haversine_km(float(bus_lat), float(bus_lng), float(stop_lat), float(stop_lng))
    else:
        dist_km = float(data.get('distance_km', 5.0))

    # ── Cyclic hour-of-day encoding ───────────────────────────────────────────
    # Use explicitly passed hour (0-23) or fall back to current server time
    hour = int(data.get('hour_of_day', datetime.datetime.now().hour))
    hour_sin = math.sin(2 * math.pi * hour / 24)
    hour_cos = math.cos(2 * math.pi * hour / 24)

    # ── Extra route-context features ─────────────────────────────────────────
    temperature     = float(data.get('temperature_c', 28.0))
    cumulative_dist = float(data.get('cumulative_dist_km', 0.0))
    stop_time       = float(data.get('stop_time_min', 2.0))

    def safe_encode(enc, val, fallback=0):
        try:
            return int(enc.transform([val])[0])
        except (ValueError, KeyError):
            return fallback

    stop_enc     = safe_encode(encoders['stop'],            stop,     0)
    weather_enc  = safe_encode(encoders['weather'],         weather,  0)
    academic_enc = safe_encode(encoders['academic_period'], academic, 0)
    day_enc      = safe_encode(encoders['day_of_week'],     day,      0)

    base = [
        stop_enc,
        round(dist_km, 3),
        weather_enc,
        academic_enc,
        day_enc,
        speed,
        occ,
        round(hour_sin, 6),
        round(hour_cos, 6),
        temperature,
        round(cumulative_dist, 3),
        round(stop_time, 1),
    ]

    feature_names = [
        'stop_enc', 'dist_km', 'weather_enc', 'academic_enc', 'day_enc',
        'speed_kmh', 'occupancy', 'hour_sin', 'hour_cos',
        'temperature_c', 'cumulative_dist_km', 'stop_time_min',
    ]

    # ── Optional features (backwards-compatible with old models) ─────────────
    extras       = []
    extra_names  = []

    if 'traffic_level' in optional_features:
        tl_map = {'Low': 0, 'Medium': 1, 'High': 2}
        extras.append(tl_map.get(data.get('traffic_level', 'Medium'), 1))
        extra_names.append('traffic_level_enc')

    if 'peak_hour' in optional_features:
        # Auto-derive peak_hour if not provided: 07–09 and 16–18 are peak
        ph = data.get('peak_hour')
        if ph is None:
            ph = 1 if hour in range(7, 10) or hour in range(16, 19) else 0
        extras.append(int(ph))
        extra_names.append('peak_hour')

    if 'road_type_enc' in optional_features:
        rt_map = {'Highway': 0, 'Main Road': 1, 'Village Road': 2}
        extras.append(rt_map.get(data.get('road_type', 'Main Road'), 1))
        extra_names.append('road_type_enc')

    if 'delay_min' in optional_features:
        extras.append(float(data.get('delay_min', 0)))
        extra_names.append('delay_min')

    # Historical bias-correction adjustment (from prediction-log endpoint).
    # When passed, it is appended as a feature so the model can learn from it.
    if 'historical_adj' in optional_features:
        extras.append(float(data.get('historical_adj', 0.0)))
        extra_names.append('historical_adj')

    return base + extras, feature_names + extra_names, dist_km


# ── Accuracy metric helpers ───────────────────────────────────────────────────
def compute_accuracy(mae: float, mean_target: float = 20.0, r2: float = None) -> float:
    """
    Return a meaningful prediction accuracy % for display.

    Uses MAPE-style normalisation: accuracy = 100 * (1 - mae / mean_target)
    Clipped to [50, 99.9] to avoid misleading extremes.
    If the stored stats include an r2 value, blend it in (r2 contributes 30%).
    """
    mape_acc = max(50.0, min(99.9, 100.0 * (1.0 - mae / mean_target)))
    if r2 is not None and 0.0 <= r2 <= 1.0:
        r2_acc = r2 * 100.0
        return round(0.7 * mape_acc + 0.3 * r2_acc, 1)
    return round(mape_acc, 1)


# ── POST /predict/boarding ────────────────────────────────────────────────────
@app.route('/predict/boarding', methods=['POST'])
def predict_boarding():
    """
    Body: {
      model: 'XGBoost'|'LSTM'|'RandomForest'|'GradientBoosting',
      stop: str,
      stop_lat: float,            (optional — stop GPS for distance calc)
      stop_lng: float,
      bus_lat: float,             (live GPS lat from driver device)
      bus_lng: float,
      speed_kmh: float,
      occupancy: int,
      weather: str,
      academic_period: str,
      day_of_week: str,
      hour_of_day: int,           (0-23, defaults to server current hour)
      temperature_c: float,       (ambient temp, default 28)
      cumulative_dist_km: float,  (distance already traveled on route)
      stop_time_min: float,       (typical dwell at this stop)
      traffic_level: str,         (Low|Medium|High)
      historical_adj: float,      (signed bias-correction from prediction log)
      delay_min: float,           (known current delay)
    }
    """
    try:
        data     = request.get_json()
        models   = load_models()
        model_id = data.get('model', 'XGBoost')

        if not models.get('encoders'):
            return jsonify({'error': 'Models not trained yet. Run train_models.py first.'}), 503

        feats, feat_names, dist_km = encode_features(data, models['encoders'])
        X     = np.array([feats])
        stats = models.get('stats', {})

        # ── Model dispatch ──────────────────────────────────────────────────
        if model_id == 'LSTM':
            if models.get('lstm') is None:
                # Silent fallback to XGBoost when keras model not present
                pred        = float(models['xgboost'].predict(X)[0])
                model_stats = stats.get('LSTM', {'mae': 1.8, 'train_time': 0, 'r2': None})
                model_id    = 'LSTM (XGBoost fallback)'
            else:
                X_s    = models['scaler_X'].transform(X)
                X_lstm = X_s.reshape(1, 1, X_s.shape[1])
                y_s    = models['lstm'].predict(X_lstm, verbose=0)
                pred   = float(models['scaler_y'].inverse_transform(y_s)[0][0])
                model_stats = stats.get('LSTM', {'mae': 1.8, 'train_time': 30, 'r2': None})
        elif model_id == 'RandomForest':
            if models.get('rf') is None:
                pred        = float(models['xgboost'].predict(X)[0])
                model_stats = stats.get('RandomForest', {'mae': 1.5, 'train_time': 10, 'r2': None})
                model_id    = 'RandomForest (XGBoost fallback)'
            else:
                pred        = float(models['rf'].predict(X)[0])
                model_stats = stats.get('RandomForest', {'mae': 1.5, 'train_time': 10, 'r2': None})
        elif model_id == 'GradientBoosting':
            pred        = float(models['gb'].predict(X)[0])
            model_stats = stats.get('GradientBoosting', {'mae': 1.4, 'train_time': 14, 'r2': None})
        else:
            pred        = float(models['xgboost'].predict(X)[0])
            model_stats = stats.get('XGBoost', {'mae': 1.2, 'train_time': 14, 'r2': None})

        # ── Apply historical bias-correction ──────────────────────────────
        # If historical_adj is passed but was NOT a training feature, add it
        # as a post-hoc correction so new institutions benefit immediately.
        historical_adj = float(data.get('historical_adj', 0.0))
        optional_path  = os.path.join(MODELS_DIR, 'optional_features.pkl')
        optional_feats = joblib.load(optional_path) if os.path.exists(optional_path) else []
        if 'historical_adj' not in optional_feats and historical_adj != 0.0:
            pred = pred + historical_adj

        pred = max(1.0, round(pred, 1))

        mae      = model_stats.get('mae', 1.5)
        r2       = model_stats.get('r2', None)
        # Mean travel time across the dataset ≈ 20 min; stored in stats when available
        mean_target = stats.get('_meta', {}).get('mean_travel_time', 20.0)
        accuracy = compute_accuracy(mae, mean_target, r2)

        eta_dt  = datetime.datetime.now() + datetime.timedelta(minutes=pred)
        eta_str = eta_dt.strftime('%I:%M %p')

        gps_used = (data.get('bus_lat') is not None and data.get('bus_lng') is not None)

        # Confidence interval: ±1 MAE
        ci_low  = max(1.0, round(pred - mae, 1))
        ci_high = round(pred + mae, 1)

        return jsonify({
            'predicted_mins': pred,
            'eta_time':       eta_str,
            'ci_low_mins':    ci_low,
            'ci_high_mins':   ci_high,
            'model':          model_id,
            'mae':            mae,
            'r2':             r2,
            'accuracy':       accuracy,
            'train_time_s':   model_stats.get('train_time', 14),
            'distance_km':    round(dist_km, 3),
            'gps_used':       gps_used,
            'bus_lat':        data.get('bus_lat'),
            'bus_lng':        data.get('bus_lng'),
            'speed_kmh':      data.get('speed_kmh', 30),
            'historical_adj': historical_adj,
            'hour_of_day':    data.get('hour_of_day', datetime.datetime.now().hour),
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


# ── POST /predict/batch ───────────────────────────────────────────────────────
@app.route('/predict/batch', methods=['POST'])
def predict_batch():
    """
    Predict boarding times for multiple stops in a single request.
    Body: {
      model: str,
      common: { bus_lat, bus_lng, speed_kmh, occupancy, weather,
                academic_period, day_of_week, hour_of_day, temperature_c,
                traffic_level, delay_min },
      stops: [
        { stop, stop_lat, stop_lng, cumulative_dist_km, stop_time_min,
          historical_adj }
      ]
    }
    Returns: { model, predictions: [{ stop, predicted_mins, eta_time,
                ci_low_mins, ci_high_mins, distance_km, gps_used }] }
    """
    try:
        data    = request.get_json()
        models  = load_models()
        model_id = data.get('model', 'XGBoost')
        common  = data.get('common', {})
        stops   = data.get('stops', [])

        if not models.get('encoders'):
            return jsonify({'error': 'Models not trained yet.'}), 503
        if not stops:
            return jsonify({'error': 'No stops provided.'}), 400

        stats  = models.get('stats', {})
        now    = datetime.datetime.now()
        results = []

        for i, stop_item in enumerate(stops):
            # Merge common fields + stop-specific overrides
            item = {**common, **stop_item}
            feats, _, dist_km = encode_features(item, models['encoders'])
            X = np.array([feats])

            if model_id == 'LSTM' and models.get('lstm') is not None:
                X_s    = models['scaler_X'].transform(X)
                X_lstm = X_s.reshape(1, 1, X_s.shape[1])
                y_s    = models['lstm'].predict(X_lstm, verbose=0)
                pred   = float(models['scaler_y'].inverse_transform(y_s)[0][0])
                model_stats = stats.get('LSTM', {'mae': 1.8, 'r2': None})
            elif model_id == 'RandomForest':
                pred = float(models['rf'].predict(X)[0])
                model_stats = stats.get('RandomForest', {'mae': 1.5, 'r2': None})
            elif model_id == 'GradientBoosting':
                pred = float(models['gb'].predict(X)[0])
                model_stats = stats.get('GradientBoosting', {'mae': 1.4, 'r2': None})
            else:
                pred = float(models['xgboost'].predict(X)[0])
                model_stats = stats.get('XGBoost', {'mae': 1.2, 'r2': None})

            # Post-hoc historical adjustment
            historical_adj = float(item.get('historical_adj', 0.0))
            optional_path  = os.path.join(MODELS_DIR, 'optional_features.pkl')
            optional_feats = joblib.load(optional_path) if os.path.exists(optional_path) else []
            if 'historical_adj' not in optional_feats and historical_adj != 0.0:
                pred = pred + historical_adj

            pred = max(1.0, round(pred, 1))
            mae  = model_stats.get('mae', 1.5)

            eta_dt  = now + datetime.timedelta(minutes=pred)
            eta_str = eta_dt.strftime('%I:%M %p')

            results.append({
                'stop':           item.get('stop', f'Stop {i+1}'),
                'predicted_mins': pred,
                'eta_time':       eta_str,
                'ci_low_mins':    max(1.0, round(pred - mae, 1)),
                'ci_high_mins':   round(pred + mae, 1),
                'distance_km':    round(dist_km, 3),
                'gps_used':       (item.get('bus_lat') is not None and item.get('bus_lng') is not None),
            })

        return jsonify({'model': model_id, 'predictions': results})
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


# ── POST /optimize/route ──────────────────────────────────────────────────────
@app.route('/optimize/route', methods=['POST'])
def optimize_route():
    """
    Body: {
      algorithm: 'NN2opt'|'Dijkstra'|'AStar'|'Genetic'|'RL',
      stops: [{ name, lat, lng, demand? }],
      destination_index: int,   (default: last stop)
      start_name: str,          (optional, overridden by bus GPS)
      bus_lat: float,
      bus_lng: float,
      bus_speed_kmh: float,     (actual speed for ETA; default 30)
      traffic_avoidance: bool,
      weather: str,
      time_of_day_hour: int,    (0-23 for time-aware traffic factor)
    }
    """
    try:
        data     = request.get_json()
        algo     = data.get('algorithm', 'NN2opt')
        stops    = data.get('stops', [])
        traffic  = data.get('traffic_avoidance', False)
        weather  = data.get('weather', 'Sunny')
        bus_lat  = data.get('bus_lat')
        bus_lng  = data.get('bus_lng')
        bus_speed = float(data.get('bus_speed_kmh', data.get('speed_kmh', 30)))
        tod_hour  = int(data.get('time_of_day_hour', datetime.datetime.now().hour))

        if not stops or len(stops) < 2:
            return jsonify({'error': 'At least 2 stops required.'}), 400

        for s in stops:
            if 'lat' not in s or 'lng' not in s:
                return jsonify({'error': f'Stop "{s.get("name","?")}" is missing lat/lng.'}), 400

        dest_idx = int(data.get('destination_index', len(stops) - 1))

        # ── Determine start stop ────────────────────────────────────────────
        gps_used = False
        if bus_lat is not None and bus_lng is not None:
            dists = [
                haversine_km(float(bus_lat), float(bus_lng), s['lat'], s['lng'])
                for s in stops
            ]
            non_dest  = [(d, i) for i, d in enumerate(dists) if i != dest_idx]
            start_idx = min(non_dest, key=lambda x: x[0])[1]
            gps_used  = True
        else:
            start_name = data.get('start_name', '')
            start_idx  = next(
                (i for i, s in enumerate(stops) if s['name'] == start_name), 0
            )
            if start_idx == dest_idx:
                start_idx = 0

        # ── Time-aware traffic factor ───────────────────────────────────────
        # Peak hours (07-09, 16-18) add extra congestion on top of weather factor
        tf = 1.0
        if traffic:
            if weather == 'Foggy':
                tf = 1.25
            elif weather == 'Rainy':
                tf = 1.20
            else:
                tf = 1.10
            # Additional peak-hour multiplier
            if tod_hour in range(7, 10) or tod_hour in range(16, 19):
                tf = round(tf * 1.10, 3)

        t0 = time.time()
        if algo == 'Dijkstra':
            result = dijkstra(stops, start_idx, dest_idx, tf, bus_speed)
        elif algo == 'AStar':
            result = astar(stops, start_idx, dest_idx, tf, bus_speed)
        elif algo == 'Genetic':
            result = genetic_algorithm(stops, start_idx, dest_idx, tf, bus_speed)
        elif algo == 'RL':
            result = rl_qlearning(stops, start_idx, dest_idx, tf, bus_speed)
        else:
            result = nearest_neighbor_2opt(stops, start_idx, dest_idx, tf, bus_speed)

        result['compute_ms']      = round((time.time() - t0) * 1000, 1)
        result['traffic_factor']  = tf
        result['gps_used']        = gps_used
        result['bus_lat']         = bus_lat
        result['bus_lng']         = bus_lng
        result['bus_speed_kmh']   = bus_speed
        result['time_of_day_hour'] = tod_hour
        return jsonify(result)

    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


# ── POST /optimize/audit ─────────────────────────────────────────────────────
@app.route('/optimize/audit', methods=['POST'])
def audit_route_endpoint():
    """
    Compute before/after distance for a single bus route.
    Body: { stops: [{name, lat, lng}], traffic_factor: float, bus_speed_kmh: float }
    """
    try:
        data      = request.get_json()
        stops     = data.get('stops', [])
        tf        = float(data.get('traffic_factor', 1.0))
        bus_speed = float(data.get('bus_speed_kmh', 30))

        if not stops or len(stops) < 2:
            return jsonify({'error': 'At least 2 stops required.'}), 400

        result = audit_route(stops, tf, bus_speed)
        return jsonify(result)
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


# ── GET /models/stats ─────────────────────────────────────────────────────────
@app.route('/models/stats', methods=['GET'])
def model_stats():
    models = load_models()
    stats  = models.get('stats', {})
    if not stats:
        return jsonify({'error': 'Models not trained yet.'}), 503

    meta        = stats.get('_meta', {})
    mean_target = meta.get('mean_travel_time', 20.0)

    out = []
    for name, s in stats.items():
        if name == '_meta':
            continue
        mae = s.get('mae', 0)
        r2  = s.get('r2', None)
        out.append({
            'model':        name,
            'mae':          mae,
            'r2':           r2,
            'mape':         s.get('mape', None),
            'accuracy':     compute_accuracy(mae, mean_target, r2),
            'train_time_s': s.get('train_time', 0),
            'n_features':   s.get('n_features', None),
            'sample_size':  meta.get('sample_size', None),
        })
    return jsonify(out)


# ── POST /models/retrain ──────────────────────────────────────────────────────
@app.route('/models/retrain', methods=['POST'])
def retrain():
    import subprocess, sys
    try:
        script = os.path.join(MODELS_DIR, 'train_models.py')
        if not os.path.exists(script):
            return jsonify({'error': 'train_models.py not found in models directory.'}), 404
        subprocess.Popen(
            [sys.executable, script],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            cwd=os.path.dirname(__file__),
        )
        _cache.clear()
        return jsonify({'message': 'Retraining started in background. Models will reload automatically on next request.'})
    except Exception as e:
        return jsonify({'error': str(e)}), 500


# ── GET /health ───────────────────────────────────────────────────────────────
@app.route('/health', methods=['GET'])
def health():
    models  = load_models()
    trained = bool(models.get('xgboost'))
    stats   = models.get('stats', {})
    meta    = stats.get('_meta', {}) if stats else {}
    return jsonify({
        'status':        'ok',
        'models_loaded': trained,
        'lstm_available': models.get('lstm') is not None,
        'port':          5001,
        'version':       '4.0',
        'sample_size':   meta.get('sample_size'),
        'features':      meta.get('feature_count'),
    })


if __name__ == '__main__':
    print('🐍 Campus Transit Python Microservice v4 — port 5001')
    load_models()
    port = int(os.environ.get('PORT', 5001))
    app.run(host='0.0.0.0', port=port, debug=False)
