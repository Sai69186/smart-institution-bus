import React, { useState, useEffect, useRef, useContext } from 'react';
import {
  MessageSquare, Send, Sparkles, Bot, User, RefreshCw, X,
  HelpCircle, ChevronDown, Radio, CornerDownLeft, Shield, AlertCircle
} from 'lucide-react';
import { AppContext } from '../context/AppContext';

const SUGGESTED_QUERIES = [
  'Where is my bus right now?',
  'Why is my bus delayed?',
  'When should I reach my boarding point?',
  'Is there another boarding point I can use?',
  'Is my current route and bus safe today?',
];

export default function AITransitAssistant({ currentView = 'dashboard' }) {
  const { apiFetch, triggerToast, currentUser } = useContext(AppContext);
  const showToast = (type, message) => {
    if (typeof triggerToast === 'function') triggerToast(message, type);
    else console.warn(`[Toast ${type}]:`, message);
  };
  const [messages, setMessages] = useState([
    {
      id: 'welcome',
      role: 'assistant',
      content: `Hello ${currentUser?.name || ''}! 👋 I am your Campus Transit AI Assistant. Ask me anything about bus locations, ETAs, delays, boarding recommendations, or route safety.`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [isExpanded, setIsExpanded] = useState(true);
  const messagesEndRef = useRef(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, loading]);

  const handleSend = async (textToSend) => {
    const query = (textToSend || input).trim();
    if (!query || loading) return;

    const userMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: query,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages(prev => [...prev, userMessage]);
    setInput('');
    setLoading(true);

    try {
      // Build conversation history (excluding IDs)
      const history = messages.slice(-5).map(m => ({
        role: m.role,
        content: m.content,
      }));

      const res = await apiFetch('/api/ai/assistant', {
        method: 'POST',
        body: JSON.stringify({
          message: query,
          history,
          currentView,
        }),
      });

      if (res && res.success) {
        const botMessage = {
          id: `bot-${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          meta: res.meta,
          isFallback: res.isFallback,
        };
        setMessages(prev => [...prev, botMessage]);
      } else {
        showToast('warning', res?.error || 'Assistant service is momentarily unavailable.');
      }
    } catch (err) {
      showToast('danger', 'Error connecting to AI Transit Assistant.');
    } finally {
      setLoading(false);
    }
  };

  const clearChat = () => {
    setMessages([
      {
        id: 'welcome-reset',
        role: 'assistant',
        content: `Conversation reset. How can I help you with your campus transit right now?`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
  };

  return (
    <div
      className="card"
      style={{
        borderRadius: '16px',
        border: '1px solid var(--border-color)',
        display: 'flex',
        flexDirection: 'column',
        height: '560px',
        padding: 0,
        overflow: 'hidden',
        background: 'var(--card-bg)',
        boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
      }}
    >
      {/* Top Header */}
      <div
        style={{
          padding: '14px 18px',
          background: 'linear-gradient(135deg, rgba(99, 102, 241, 0.1) 0%, rgba(168, 85, 247, 0.05) 100%)',
          borderBottom: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '10px',
              background: 'linear-gradient(135deg, var(--primary) 0%, #8b5cf6 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              boxShadow: '0 4px 12px rgba(99, 102, 241, 0.25)',
            }}
          >
            <Bot size={18} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
              AI Transit Assistant
              <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', background: 'var(--emerald)' }} />
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              Real-time campus telemetry & smart reasoning
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button
            onClick={clearChat}
            className="btn btn-secondary btn-sm"
            style={{ padding: '4px 8px', fontSize: '0.72rem', display: 'flex', alignItems: 'center', gap: '4px' }}
            title="Clear conversation"
          >
            <RefreshCw size={12} /> Clear
          </button>
        </div>
      </div>

      {/* Messages Scroll Area */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
        }}
      >
        {messages.map((m) => {
          const isUser = m.role === 'user';
          return (
            <div
              key={m.id}
              style={{
                display: 'flex',
                gap: '8px',
                alignItems: 'flex-start',
                flexDirection: isUser ? 'row-reverse' : 'row',
              }}
            >
              {/* Avatar */}
              <div
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '50%',
                  background: isUser ? 'var(--primary)' : 'rgba(99, 102, 241, 0.15)',
                  color: isUser ? '#fff' : 'var(--primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  fontSize: '0.75rem',
                }}
              >
                {isUser ? <User size={14} /> : <Sparkles size={14} />}
              </div>

              {/* Message Bubble */}
              <div
                style={{
                  maxWidth: '80%',
                  padding: '10px 14px',
                  borderRadius: isUser ? '16px 4px 16px 16px' : '4px 16px 16px 16px',
                  background: isUser
                    ? 'linear-gradient(135deg, var(--primary) 0%, #7c3aed 100%)'
                    : 'var(--bg-elevated, rgba(255, 255, 255, 0.05))',
                  color: isUser ? '#fff' : 'var(--text-primary)',
                  border: isUser ? 'none' : '1px solid var(--border-color)',
                  fontSize: '0.84rem',
                  lineHeight: 1.5,
                  boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                }}
              >
                <div>{m.content}</div>
                <div
                  style={{
                    fontSize: '0.62rem',
                    color: isUser ? 'rgba(255,255,255,0.7)' : 'var(--text-muted)',
                    textAlign: 'right',
                    marginTop: '4px',
                  }}
                >
                  {m.timestamp}
                </div>
              </div>
            </div>
          );
        })}

        {loading && (
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <div
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '50%',
                background: 'rgba(99, 102, 241, 0.15)',
                color: 'var(--primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Sparkles size={14} />
            </div>
            <div
              style={{
                padding: '8px 14px',
                borderRadius: '12px',
                background: 'var(--bg-elevated, rgba(255, 255, 255, 0.05))',
                border: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '0.78rem',
                color: 'var(--text-muted)',
              }}
            >
              <div className="spin" style={{ width: '12px', height: '12px', border: '2px solid var(--primary)', borderTopColor: 'transparent', borderRadius: '50%' }} />
              Thinking with live bus context...
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Suggested Prompt Chips */}
      <div
        style={{
          padding: '8px 14px',
          background: 'rgba(0,0,0,0.02)',
          borderTop: '1px solid var(--border-color)',
          display: 'flex',
          gap: '6px',
          overflowX: 'auto',
          whiteSpace: 'nowrap',
        }}
      >
        {SUGGESTED_QUERIES.map((sq, i) => (
          <button
            key={i}
            onClick={() => handleSend(sq)}
            disabled={loading}
            style={{
              padding: '4px 10px',
              borderRadius: '100px',
              border: '1px solid var(--border-color)',
              background: 'var(--card-bg)',
              color: 'var(--text-secondary)',
              fontSize: '0.72rem',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              transition: 'all 0.15s ease',
            }}
          >
            <Sparkles size={10} style={{ color: 'var(--primary)' }} />
            {sq}
          </button>
        ))}
      </div>

      {/* Input Box */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        style={{
          padding: '10px 14px',
          background: 'var(--card-bg)',
          borderTop: '1px solid var(--border-color)',
          display: 'flex',
          gap: '8px',
          alignItems: 'center',
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask AI Assistant about bus status, route, boarding..."
          disabled={loading}
          style={{
            flex: 1,
            padding: '10px 14px',
            borderRadius: '10px',
            border: '1px solid var(--border-color)',
            background: 'var(--bg-elevated, rgba(255, 255, 255, 0.05))',
            color: 'var(--text-primary)',
            fontSize: '0.84rem',
            outline: 'none',
          }}
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="btn btn-primary"
          style={{
            padding: '10px 14px',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Send size={15} />
        </button>
      </form>
    </div>
  );
}
