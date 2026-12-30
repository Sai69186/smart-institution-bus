"""
app.py  — Campus Transit AI Python Microservice  (v5 — fixed ML shapes + demand prediction + multi-objective routing)
Port 5001.

Endpoints:
  POST /predict/boarding    — predict boarding arrival time (ML models, shape-safe)
  POST /predict/batch       — predict boarding time for a batch of stops
  POST /predict/demand      — predict expected student count per stop
  POST /optimize/route      — multi-objective optimization (distance + traffic + student count)
  POST /optimize/audit      — before/after distance, ETA, and student-wait comparison
  GET  /models/stats        — model accuracy stats (MAE, MAPE, R²)
  POST /models/retrain      — retrain all prediction models
  GET  /health              — health check
"""
import os, time, joblib, traceback, math, datetime
import numpy as np
from flask import Flask, request, jsonify
from flask_cors import CORS  # pyrefly: ignore[untyped-import]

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

MODELS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'models')

# ── Safe numeric parsing helpers ──────────────────────────────────────────────
def _safe_float(val, default: float = 0.0) -> float:
    if val is None or val == '':
        return default
    try:
        num = float(val)
        return num if math.isfinite(num) else default
    except (TypeError, ValueError):
        return default


def _safe_opt_float(val) -> float | None:
    if val is None or val == '':
        return None
    try:
        num = float(val)
        return num if math.isfinite(num) else None
    except (TypeError, ValueError):
        return None


def _safe_int(val, default: int = 0) -> int:
    if val is None or val == '':
        return default
    try:
        return round(float(val))
    except (TypeError, ValueError):
        return default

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

        feat_list_path = os.path.join(MODELS_DIR, 'feature_list.pkl')
        _cache['feature_list'] = joblib.load(feat_list_path) if os.path.exists(feat_list_path) else []

        opt_feat_path = os.path.join(MODELS_DIR, 'optional_features.pkl')
        _cache['optional_features'] = joblib.load(opt_feat_path) if os.path.exists(opt_feat_path) else []

        # Random Forest is large (~300MB) — load only if present
        rf_path = os.path.join(MODELS_DIR, 'rf_model.pkl')
        _cache['rf'] = joblib.load(rf_path) if os.path.exists(rf_path) else None

        opt_stats_path = os.path.join(MODELS_DIR, 'optimization_stats.pkl')
        if os.path.exists(opt_stats_path):
            _cache['optimization_stats'] = joblib.load(opt_stats_path)

        stop_coords_path = os.path.join(MODELS_DIR, 'stop_coords_lookup.pkl')
        if os.path.exists(stop_coords_path):
            _cache['stop_coords_lookup'] = joblib.load(stop_coords_path)

        try:
            # pyrefly: ignore[missing-import]
            from tensorflow.keras.models import load_model as keras_load
            lstm_path = os.path.join(MODELS_DIR, 'lstm_model.keras')
            _cache['lstm'] = keras_load(lstm_path) if os.path.exists(lstm_path) else None
        except ImportError:
            _cache['lstm'] = None

        expected_n = getattr(_cache.get('xgboost'), 'n_features_in_', len(_cache.get('feature_list', [])))
        print(f'✅ ML models loaded (expected features: {expected_n}).')
    except (FileNotFoundError, OSError) as e:
        print(f'⚠  Models not trained yet: {e}')
    except Exception as e:
        print(f'⚠  Failed to load ML models: {e}')
    return _cache


# ── Feature engineering (auto-matches trained model schema) ──────────────────
def _normalize_weather(weather: str) -> str:
    WEATHER_NORM = {
        'Cloudy': 'Sunny', 'Clear': 'Sunny', 'Hot': 'Sunny', 'Overcast': 'Sunny',
        'Rainy': 'Rainy', 'Rain': 'Rainy', 'Wet': 'Rainy',
        'Foggy': 'Foggy', 'Fog': 'Foggy', 'Mist': 'Foggy', 'Sunny': 'Sunny',
    }
    return WEATHER_NORM.get(weather, 'Sunny')


def _safe_encode(enc, val, fallback=0):
    try:
        return int(enc.transform([val])[0])
    except (ValueError, KeyError):
        return fallback


def encode_features(data: dict, models: dict) -> tuple:
    """
    Returns (feature_vector: list, feature_names: list, dist_km: float).

    Automatically matches the exact feature layout expected by the loaded model:
      • 11-feature v3 models (currently saved .pkl files):
          stop_enc, stop_distance_km, weather_enc, academic_period_enc,
          day_of_week_enc, speed_kmh, occupancy, traffic_level,
          peak_hour, road_type_enc, delay_min
      • 12+ optional v4 models (if retrained with cyclic hour / temp / dwell):
          uses the extended v4 vector when feature_list / n_features_in_ matches.
    """
    encoders          = models['encoders']
    feature_list      = models.get('feature_list') or []
    optional_features = models.get('optional_features') or []
    expected_n        = getattr(models.get('xgboost'), 'n_features_in_', None)

    stop     = data.get('stop', 'Vadlamudi Bus Stand')
    weather  = _normalize_weather(data.get('weather', 'Sunny'))
    academic = data.get('academic_period', 'Regular Semester')
    day      = data.get('day_of_week', 'Monday')
    raw_spd  = _safe_float(data.get('speed_kmh', 30), 30.0)
    # Floor speed if bus is temporarily stopped/standby so travel-time model stays realistic
    speed    = max(15.0, min(80.0, raw_spd if raw_spd > 0 else 28.0))
    occ      = max(0, _safe_int(data.get('occupancy', 20), 20))

    # Distance (haversine if GPS available, else fallback)
    bus_lat  = data.get('bus_lat')
    bus_lng  = data.get('bus_lng')
    stop_lat = data.get('stop_lat')
    stop_lng = data.get('stop_lng')

    b_lat = _safe_opt_float(bus_lat)
    b_lng = _safe_opt_float(bus_lng)
    s_lat = _safe_opt_float(stop_lat)
    s_lng = _safe_opt_float(stop_lng)
    if b_lat is not None and b_lng is not None and s_lat is not None and s_lng is not None:
        dist_km = haversine_km(b_lat, b_lng, s_lat, s_lng)
    else:
        dist_km = max(0.0, _safe_float(data.get('distance_km', data.get('stop_distance_km', 5.0)), 5.0))

    hour = _safe_int(data.get('hour_of_day'), datetime.datetime.now().hour) % 24
    hour_sin = math.sin(2 * math.pi * hour / 24)
    hour_cos = math.cos(2 * math.pi * hour / 24)

    temperature     = _safe_float(data.get('temperature_c', 28.0), 28.0)
    cumulative_dist = max(0.0, _safe_float(data.get('cumulative_dist_km', 0.0), 0.0))
    stop_time       = max(0.0, _safe_float(data.get('stop_time_min', 2.0), 2.0))

    tl_map = {'Low': 0, 'Medium': 1, 'High': 2}
    rt_map = {'Highway': 0, 'Main Road': 1, 'Village Road': 2}

    traffic_level_enc = tl_map.get(data.get('traffic_level', 'Medium'), 1)
    ph = data.get('peak_hour')
    if ph is None:
        ph = 1 if hour in range(7, 10) or hour in range(16, 19) else 0
    peak_hour_val = 1 if _safe_int(ph, 0) else 0
    road_type_enc = rt_map.get(data.get('road_type', 'Main Road'), 1)
    delay_min_val = _safe_float(data.get('delay_min', 0.0), 0.0)
    hist_adj_val  = _safe_float(data.get('historical_adj', 0.0), 0.0)

    # Sunday isn't in the 6-day training encoder; map to Saturday (closest weekend pattern)
    if day == 'Sunday' and 'Sunday' not in encoders['day_of_week'].classes_:
        day_for_enc = 'Saturday'
    else:
        day_for_enc = day

    value_map = {
        'stop_enc':            _safe_encode(encoders['stop'],            stop,        0),
        'stop_distance_km':    round(dist_km, 3),
        'dist_km':             round(dist_km, 3),
        'weather_enc':         _safe_encode(encoders['weather'],         weather,     0),
        'academic_period_enc': _safe_encode(encoders['academic_period'], academic,    0),
        'academic_enc':        _safe_encode(encoders['academic_period'], academic,    0),
        'day_of_week_enc':     _safe_encode(encoders['day_of_week'],     day_for_enc, 0),
        'day_enc':             _safe_encode(encoders['day_of_week'],     day_for_enc, 0),
        'speed_kmh':           speed,
        'occupancy':           occ,
        'hour_sin':            round(hour_sin, 6),
        'hour_cos':            round(hour_cos, 6),
        'temperature_c':       temperature,
        'cumulative_dist_km':  round(cumulative_dist, 3),
        'stop_time_min':       round(stop_time, 1),
        'traffic_level':       traffic_level_enc,
        'traffic_level_enc':   traffic_level_enc,
        'peak_hour':           peak_hour_val,
        'road_type_enc':       road_type_enc,
        'delay_min':           delay_min_val,
        'historical_adj':      hist_adj_val,
    }

    # Exact schema match using saved feature_list.pkl (prevents shape mismatch!)
    if feature_list and (expected_n is None or len(feature_list) == expected_n):
        feats = [value_map[name] for name in feature_list]
        return feats, list(feature_list), dist_km

    # Legacy fallback if feature_list.pkl missing
    base_names = [
        'stop_enc', 'dist_km', 'weather_enc', 'academic_enc', 'day_enc',
        'speed_kmh', 'occupancy',
    ]
    if expected_n is None or expected_n > 11:
        base_names += ['hour_sin', 'hour_cos', 'temperature_c', 'cumulative_dist_km', 'stop_time_min']

    names = list(base_names)
    for opt in optional_features:
        if opt in value_map and opt not in names:
            names.append(opt)

    if expected_n is not None:
        if len(names) > expected_n:
            names = names[:expected_n]
        while len(names) < expected_n:
            names.append('delay_min')

    return [value_map[name] for name in names], names, dist_km


def _dispatch_model(model_id: str, X: np.ndarray, models: dict) -> tuple:
    """Safely run prediction across XGBoost / RandomForest / GradientBoosting / LSTM."""
    stats = models.get('stats', {})
    if model_id == 'LSTM':
        if models.get('lstm') is None:
            pred = float(models['xgboost'].predict(X)[0])
            return pred, stats.get('LSTM', {'mae': 1.8, 'train_time': 0, 'r2': None}), 'LSTM (XGBoost fallback)'
        X_s    = models['scaler_X'].transform(X)
        X_lstm = X_s.reshape(1, 1, X_s.shape[1])
        y_s    = models['lstm'].predict(X_lstm, verbose=0)
        pred   = float(models['scaler_y'].inverse_transform(y_s)[0][0])
        return pred, stats.get('LSTM', {'mae': 1.8, 'train_time': 30, 'r2': None}), 'LSTM'
    elif model_id in ('RandomForest', 'Random Forest'):
        if models.get('rf') is None:
            pred = float(models['xgboost'].predict(X)[0])
            return pred, stats.get('RandomForest', {'mae': 1.5, 'train_time': 10, 'r2': None}), 'RandomForest (XGBoost fallback)'
        pred = float(models['rf'].predict(X)[0])
        return pred, stats.get('RandomForest', {'mae': 1.5, 'train_time': 10, 'r2': None}), 'RandomForest'
    elif model_id in ('GradientBoosting', 'Gradient Boosting'):
        pred = float(models['gb'].predict(X)[0])
        return pred, stats.get('GradientBoosting', {'mae': 1.4, 'train_time': 14, 'r2': None}), 'GradientBoosting'
    else:
        pred = float(models['xgboost'].predict(X)[0])
        return pred, stats.get('XGBoost', {'mae': 1.2, 'train_time': 14, 'r2': None}), 'XGBoost'


# ── Accuracy metric helpers ───────────────────────────────────────────────────
def compute_accuracy(mae: float, mean_target: float = 20.0, r2: float | None = None) -> float:
    denom = mean_target if mean_target and mean_target > 0 else 20.0
    mape_acc = max(50.0, min(99.9, 100.0 * (1.0 - mae / denom)))
    if r2 is not None and 0.0 <= r2 <= 1.0:
        r2_acc = r2 * 100.0
        return round(0.7 * mape_acc + 0.3 * r2_acc, 1)
    return round(mape_acc, 1)


# ── Student demand prediction helper ─────────────────────────────────────────
def estimate_stop_demand(
    assigned_count: int,
    historical_rate: float | None = None,
    day_of_week: str = 'Monday',
    weather: str = 'Sunny',
    academic_period: str = 'Regular Semester',
    confirmed_checkins: int = 0,
    absent_today: int = 0,
    bus_capacity: int | None = None,
) -> dict:
    """
    Predict expected number of students boarding at a stop.
    Combines:
      • Registered student count at the stop
      • Historical attendance rate for that stop/weekday (when DB provides it)
      • Day-of-week, weather, and academic-period attendance multipliers
      • Real-time confirmed check-ins (floor) and reported absences (ceiling)
    """
    base = max(0, _safe_int(assigned_count, 0))
    confirmed = max(0, _safe_int(confirmed_checkins, 0))
    absent = max(0, _safe_int(absent_today, 0))

    # Empirical attendance modifiers
    dow_mult = {
        'Monday': 0.94, 'Tuesday': 0.96, 'Wednesday': 0.96,
        'Thursday': 0.95, 'Friday': 0.91, 'Saturday': 0.72, 'Sunday': 0.25,
    }.get(day_of_week, 0.92)

    w_norm = _normalize_weather(weather)
    weather_mult = {'Sunny': 1.00, 'Rainy': 0.86, 'Foggy': 0.82}.get(w_norm, 1.00)

    acad_mult = {
        'Regular Semester': 1.00,
        'Exam Week':        1.05,  # high turnout during exams
        'Holidays':         0.20,  # sharp drop during holidays
    }.get(academic_period, 1.00)

    # Blend historical DB rate (70%) with contextual prior (30%) when available
    prior_rate = min(1.0, dow_mult * weather_mult * acad_mult)
    if historical_rate is not None and 0.0 <= historical_rate <= 1.0:
        eff_rate = 0.70 * historical_rate * weather_mult * (acad_mult if acad_mult != 1.0 else 1.0) + 0.30 * prior_rate
        confidence = 'HIGH'
    else:
        eff_rate = prior_rate
        confidence = 'MEDIUM' if base > 0 else 'LOW'

    eff_rate = max(0.05, min(1.0, eff_rate)) if base > 0 else 0.0
    available_pool = max(0, base - absent)
    raw_pred = available_pool * eff_rate

    # Cannot predict fewer students than already confirmed waiting at the stop
    predicted = max(confirmed, round(raw_pred))
    if base > 0:
        predicted = min(max(base, confirmed), predicted)

    load_pct = round((predicted / bus_capacity) * 100, 1) if bus_capacity and bus_capacity > 0 else None

    return {
        'assigned_count': base,
        'absent_today': absent,
        'confirmed_checkins': confirmed,
        'predicted_demand': predicted,
        'attendance_rate_pct': round(eff_rate * 100, 1),
        'confidence': confidence,
        'load_pct': load_pct,
        'factors': {
            'day_multiplier': dow_mult,
            'weather_multiplier': weather_mult,
            'academic_multiplier': acad_mult,
            'historical_rate_used': historical_rate is not None,
        },
    }


# ── POST /predict/boarding ────────────────────────────────────────────────────
@app.route('/predict/boarding', methods=['POST'])
def predict_boarding():
    try:
        data     = request.get_json(silent=True) or {}
        models   = load_models()
        model_id = data.get('model', 'XGBoost')

        if not models.get('encoders') or not models.get('xgboost'):
            return jsonify({'error': 'Models not trained yet.'}), 503

        feats, feat_names, dist_km = encode_features(data, models)
        X = np.array([feats], dtype=float)
        stats = models.get('stats', {})

        pred, model_stats, resolved_model = _dispatch_model(model_id, X, models)

        # Post-hoc historical bias correction if not a training feature
        historical_adj = _safe_float(data.get('historical_adj', 0.0), 0.0)
        if 'historical_adj' not in (models.get('optional_features') or []) and historical_adj != 0.0:
            pred = pred + historical_adj

        pred = max(1.0, round(pred, 1))
        mae  = model_stats.get('mae', 1.5)
        r2   = model_stats.get('r2', None)
        mean_target = stats.get('_meta', {}).get('mean_travel_time', 20.0)
        accuracy = compute_accuracy(mae, mean_target, r2)

        eta_dt  = datetime.datetime.now() + datetime.timedelta(minutes=pred)
        eta_str = eta_dt.strftime('%I:%M %p')
        gps_used = (data.get('bus_lat') is not None and data.get('bus_lng') is not None)

        return jsonify({
            'predicted_mins': pred,
            'eta_time':       eta_str,
            'ci_low_mins':    max(1.0, round(pred - mae, 1)),
            'ci_high_mins':   round(pred + mae, 1),
            'model':          resolved_model,
            'mae':            mae,
            'r2':             r2,
            'accuracy':       accuracy,
            'train_time_s':   model_stats.get('train_time', 14),
            'distance_km':    round(dist_km, 3),
            'gps_used':       gps_used,
            'bus_lat':        data.get('bus_lat'),
            'bus_lng':        data.get('bus_lng'),
            'speed_kmh':      data.get('speed_kmh', 30),
            'features_used':  len(feat_names),
            'historical_adj': historical_adj,
            'hour_of_day':    data.get('hour_of_day', datetime.datetime.now().hour),
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


# ── POST /predict/batch ───────────────────────────────────────────────────────
@app.route('/predict/batch', methods=['POST'])
def predict_batch():
    try:
        data     = request.get_json(silent=True) or {}
        models   = load_models()
        model_id = data.get('model', 'XGBoost')
        common   = data.get('common', {})
        stops    = data.get('stops', [])

        if not models.get('encoders') or not models.get('xgboost'):
            return jsonify({'error': 'Models not trained yet.'}), 503
        if not stops:
            return jsonify({'error': 'No stops provided.'}), 400

        now     = datetime.datetime.now()
        results = []
        opt_feats = models.get('optional_features') or []

        for i, stop_item in enumerate(stops):
            item = {**common, **stop_item}
            feats, _, dist_km = encode_features(item, models)
            X = np.array([feats], dtype=float)

            pred, model_stats, resolved_model = _dispatch_model(model_id, X, models)
            historical_adj = _safe_float(item.get('historical_adj', 0.0), 0.0)
            if 'historical_adj' not in opt_feats and historical_adj != 0.0:
                pred = pred + historical_adj

            pred = max(1.0, round(pred, 1))
            mae  = model_stats.get('mae', 1.5)
            eta_str = (now + datetime.timedelta(minutes=pred)).strftime('%I:%M %p')

            results.append({
                'stop':           item.get('stop', f'Stop {i+1}'),
                'predicted_mins': pred,
                'eta_time':       eta_str,
                'ci_low_mins':    max(1.0, round(pred - mae, 1)),
                'ci_high_mins':   round(pred + mae, 1),
                'distance_km':    round(dist_km, 3),
                'gps_used':       (item.get('bus_lat') is not None and item.get('bus_lng') is not None),
                'model':          resolved_model,
            })

        return jsonify({'model': model_id, 'predictions': results})
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


# ── POST /predict/demand ──────────────────────────────────────────────────────
@app.route('/predict/demand', methods=['POST'])
def predict_demand():
    """
    Predict expected student counts (demand) for one or more stops.
    Body: {
      weather: str,
      academic_period: str,
      day_of_week: str,
      bus_capacity?: int,
      stops: [
        { stop, assigned_count, historical_rate?, confirmed_checkins?, absent_today? }
      ]
    }
    """
    try:
        data            = request.get_json(silent=True) or {}
        weather         = data.get('weather', 'Sunny')
        academic_period = data.get('academic_period', 'Regular Semester')
        day_of_week     = data.get('day_of_week', datetime.datetime.now().strftime('%A'))
        bus_capacity    = _safe_int(data.get('bus_capacity'), 0) or None
        stops           = data.get('stops', [])

        if not stops:
            return jsonify({'error': 'No stops provided.'}), 400

        predictions = []
        total_assigned = 0
        total_predicted = 0
        total_confirmed = 0

        for s in stops:
            est = estimate_stop_demand(
                assigned_count=s.get('assigned_count', 0),
                historical_rate=_safe_opt_float(s.get('historical_rate')),
                day_of_week=day_of_week,
                weather=weather,
                academic_period=academic_period,
                confirmed_checkins=s.get('confirmed_checkins', 0),
                absent_today=s.get('absent_today', 0),
                bus_capacity=bus_capacity,
            )
            est['stop'] = s.get('stop', '')
            predictions.append(est)
            total_assigned += est['assigned_count']
            total_predicted += est['predicted_demand']
            total_confirmed += est['confirmed_checkins']

        cap = bus_capacity if bus_capacity and bus_capacity > 0 else None
        return jsonify({
            'weather': weather,
            'academic_period': academic_period,
            'day_of_week': day_of_week,
            'total_assigned': total_assigned,
            'total_predicted_demand': total_predicted,
            'total_confirmed_checkins': total_confirmed,
            'bus_capacity': cap,
            'predicted_load_pct': round((total_predicted / cap) * 100, 1) if cap else None,
            'overloaded': bool(cap and total_predicted > cap),
            'stops': predictions,
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


# ── POST /optimize/route ──────────────────────────────────────────────────────
@app.route('/optimize/route', methods=['POST'])
def optimize_route():
    """
    Body: {
      algorithm: 'NN2opt'|'Dijkstra'|'AStar'|'Genetic'|'RL',
      stops: [{ name, lat, lng, demand?, traffic_factor? }],
      destination_index: int,
      start_name: str,
      bus_lat: float,
      bus_lng: float,
      bus_speed_kmh: float,
      bus_capacity: int,
      traffic_avoidance: bool,
      traffic_zones: [{ name?, lat, lng, radius_km?, multiplier? }],
      weights: { distance?, traffic?, demand? },
      weather: str,
      time_of_day_hour: int,
    }
    """
    try:
        data              = request.get_json(silent=True) or {}
        algo              = data.get('algorithm', 'NN2opt')
        stops             = data.get('stops', [])
        traffic_avoidance = bool(data.get('traffic_avoidance', False))
        traffic_zones     = data.get('traffic_zones')
        weights           = data.get('weights')
        weather           = data.get('weather', 'Sunny')
        bus_lat           = data.get('bus_lat')
        bus_lng           = data.get('bus_lng')
        raw_speed         = _safe_float(data.get('bus_speed_kmh', data.get('speed_kmh', 30)), 30.0)
        bus_speed         = max(15.0, raw_speed) if raw_speed > 0 else 30.0
        bus_capacity      = _safe_int(data.get('bus_capacity'), 0) or None
        tod_hour          = _safe_int(data.get('time_of_day_hour'), datetime.datetime.now().hour) % 24

        if not stops or len(stops) < 2:
            return jsonify({'error': 'At least 2 stops required.'}), 400

        norm_stops = []
        for s in stops:
            lat = _safe_opt_float(s.get('lat'))
            lng = _safe_opt_float(s.get('lng'))
            if lat is None or lng is None:
                return jsonify({'error': f'Stop "{s.get("name","?")}" has missing or invalid lat/lng.'}), 400
            norm_stops.append({**s, 'lat': lat, 'lng': lng})
        stops = norm_stops

        dest_idx = _safe_int(data.get('destination_index', len(stops) - 1), len(stops) - 1)
        dest_idx = max(0, min(len(stops) - 1, dest_idx))

        # Determine start stop
        gps_used = False
        b_lat = _safe_opt_float(bus_lat)
        b_lng = _safe_opt_float(bus_lng)
        if b_lat is not None and b_lng is not None:
            dists = [
                haversine_km(b_lat, b_lng, s['lat'], s['lng'])
                for s in stops
            ]
            non_dest  = [(d, i) for i, d in enumerate(dists) if i != dest_idx]
            start_idx = min(non_dest, key=lambda x: x[0])[1] if non_dest else 0
            gps_used  = True
        else:
            start_name = data.get('start_name', '')
            start_idx  = next(
                (i for i, s in enumerate(stops) if s['name'] == start_name), 0
            )
            if start_idx == dest_idx and len(stops) > 1:
                start_idx = 0

        # Base time- and weather-aware traffic factor
        w_norm = _normalize_weather(weather)
        tf = 1.0
        if traffic_avoidance:
            if w_norm == 'Foggy':
                tf = 1.25
            elif w_norm == 'Rainy':
                tf = 1.20
            else:
                tf = 1.10
            if tod_hour in range(7, 10) or tod_hour in range(16, 19):
                tf = round(tf * 1.10, 3)

        t0 = time.time()
        if algo == 'Dijkstra':
            result = dijkstra(stops, start_idx, dest_idx, traffic_factor=tf, bus_speed_kmh=bus_speed, traffic_zones=traffic_zones, traffic_avoidance=traffic_avoidance, weights=weights, bus_capacity=bus_capacity)
        elif algo == 'AStar':
            result = astar(stops, start_idx, dest_idx, traffic_factor=tf, bus_speed_kmh=bus_speed, traffic_zones=traffic_zones, traffic_avoidance=traffic_avoidance, weights=weights, bus_capacity=bus_capacity)
        elif algo == 'Genetic':
            result = genetic_algorithm(stops, start_idx, dest_idx, traffic_factor=tf, bus_speed_kmh=bus_speed, traffic_zones=traffic_zones, traffic_avoidance=traffic_avoidance, weights=weights, bus_capacity=bus_capacity)
        elif algo == 'RL':
            result = rl_qlearning(stops, start_idx, dest_idx, traffic_factor=tf, bus_speed_kmh=bus_speed, traffic_zones=traffic_zones, traffic_avoidance=traffic_avoidance, weights=weights, bus_capacity=bus_capacity)
        else:
            result = nearest_neighbor_2opt(stops, start_idx, dest_idx, traffic_factor=tf, bus_speed_kmh=bus_speed, traffic_zones=traffic_zones, traffic_avoidance=traffic_avoidance, weights=weights, bus_capacity=bus_capacity)

        result['compute_ms']       = round((time.time() - t0) * 1000, 1)
        result['base_traffic_factor'] = tf
        result['gps_used']         = gps_used
        result['bus_lat']          = bus_lat
        result['bus_lng']          = bus_lng
        result['bus_speed_kmh']    = bus_speed
        result['time_of_day_hour'] = tod_hour
        return jsonify(result)

    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


# ── POST /optimize/audit ─────────────────────────────────────────────────────
@app.route('/optimize/audit', methods=['POST'])
def audit_route_endpoint():
    try:
        data              = request.get_json(silent=True) or {}
        stops             = data.get('stops', [])
        tf                = max(0.5, _safe_float(data.get('traffic_factor', 1.0), 1.0))
        bus_speed         = max(15.0, _safe_float(data.get('bus_speed_kmh', 30), 30.0))
        traffic_avoidance = bool(data.get('traffic_avoidance', tf > 1.0))
        traffic_zones     = data.get('traffic_zones')
        weights           = data.get('weights')
        bus_capacity      = _safe_int(data.get('bus_capacity'), 0) or None

        if not stops or len(stops) < 2:
            return jsonify({'error': 'At least 2 stops required.'}), 400

        norm_stops = []
        for s in stops:
            lat = _safe_opt_float(s.get('lat'))
            lng = _safe_opt_float(s.get('lng'))
            if lat is None or lng is None:
                return jsonify({'error': f'Stop "{s.get("name","?")}" has missing or invalid lat/lng.'}), 400
            norm_stops.append({**s, 'lat': lat, 'lng': lng})
        stops = norm_stops

        result = audit_route(stops, tf, bus_speed, traffic_zones, traffic_avoidance, weights, bus_capacity)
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
    expected_n  = getattr(models.get('xgboost'), 'n_features_in_', None)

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
            'n_features':   s.get('n_features', expected_n),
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
    expected_n = getattr(models.get('xgboost'), 'n_features_in_', None)
    return jsonify({
        'status':         'ok',
        'models_loaded':  trained,
        'lstm_available': models.get('lstm') is not None,
        'rf_available':   models.get('rf') is not None,
        'port':           5001,
        'version':        '5.0',
        'sample_size':    meta.get('sample_size'),
        'features':       expected_n or meta.get('feature_count'),
    })


if __name__ == '__main__':
    print('🐍 Campus Transit Python Microservice v5 — port 5001')
    load_models()
    port = int(os.environ.get('PORT', 5001))
    app.run(host='0.0.0.0', port=port, debug=False)
