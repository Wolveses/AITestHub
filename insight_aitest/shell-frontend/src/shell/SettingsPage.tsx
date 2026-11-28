import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldAlert } from 'lucide-react';
import { SettingsPanel } from '../modules/ai/components/SettingsPanel';
import { useAuthStore } from '../shared/store/authStore';

export function SettingsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);

  if (user?.role !== 'admin') {
    return (
      <div style={{ padding: 24, color: 'var(--text-primary)', maxWidth: 860, margin: '0 auto' }}>
        <div
          style={{
            marginTop: 32,
            padding: 32,
            borderRadius: 10,
            border: '1px solid var(--border)',
            background: 'var(--bg-card)',
            textAlign: 'center',
          }}
        >
          <ShieldAlert size={32} strokeWidth={1.5} style={{ color: 'var(--warning)', marginBottom: 12 }} />
          <h3 style={{ margin: '0 0 8px', fontSize: 16 }}>{t('settings.adminOnlyTitle')}</h3>
          <p style={{ margin: '0 0 20px', fontSize: 13, color: 'var(--text-secondary)' }}>
            {t('settings.adminOnlyDesc')}
          </p>
          <button
            onClick={() => navigate('/')}
            style={{
              background: 'var(--accent)',
              color: 'var(--bg-base)',
              border: 'none',
              borderRadius: 6,
              padding: '8px 18px',
              cursor: 'pointer',
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {t('settings.backHome')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ padding: '24px 28px 40px', color: 'var(--text-primary)', maxWidth: 1080, margin: '0 auto' }}>
      <div style={{ marginBottom: 24, paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
        <h2 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>{t('nav.systemSettings')}</h2>
        <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 6 }}>
          {t('settings.pageSubtitle')}
        </div>
      </div>

      <SettingsPanel />
    </div>
  );
}
