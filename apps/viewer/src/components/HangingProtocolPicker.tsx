import type { HangingProtocol } from '../lib/hanging';
import { t, type UiLanguage } from '../lib/i18n';

interface Props {
  currentProtocolId: string;
  protocols: HangingProtocol[];
  onSelect: (id: string) => void;
  disabled?: boolean;
  /**
   * A4-01 — true only when the current protocol actually differs
   * from the modality-resolved default for the open study (the parent
   * computes it). The 'session override' note is rendered ONLY then:
   * it used to render unconditionally, so it showed as an amber
   * warning even in the empty state and whenever the picked protocol
   * happened to be the modality default.
   */
  isOverride?: boolean;
  /** UI language for chrome labels (Phase 4 §12); defaults to English. */
  language?: UiLanguage;
}

/**
 * HangingProtocolPicker — a stateless select for the hanging protocol.
 * It holds no app state: the parent owns the current protocol id and
 * applies the selection (layout + display sets) when onSelect fires.
 * A user-picked protocol that differs from the modality default is a
 * session override: it replaces the modality-resolved default for
 * this session only and is not persisted as a clinical preference.
 */
export default function HangingProtocolPicker({
  currentProtocolId,
  protocols,
  onSelect,
  disabled = false,
  isOverride = false,
  language = 'en',
}: Props) {
  // Phase 4 (§13) — protocol-select clipping re-check: the toolbar caps
  // this select at max-width 116px (96px at ≤1366px) BY DESIGN so the
  // single-row toolbar survives long names — a long custom protocol
  // name is therefore truncated in the CLOSED select. The full name
  // stays readable: the dropdown list shows it, and this title tooltip
  // carries the exact selected protocol (name + layout) on hover.
  const currentProtocol = protocols.find((p) => p.id === currentProtocolId);
  const currentProtocolTitle = currentProtocol
    ? `${currentProtocol.name} (${currentProtocol.layout})`
    : t(language, 'protocolTitle');
  return (
    <span className="toolbar-group" aria-label={t(language, 'protocolGroup')}>
      <label title={t(language, 'protocolTitle')}>
        <span className="protocol-text-label">{t(language, 'protocolLabel')}</span>
        <select
          aria-label={t(language, 'protocolGroup')}
          title={currentProtocolTitle}
          value={currentProtocolId}
          disabled={disabled}
          onChange={(e) => {
            if (e.target.value) onSelect(e.target.value);
          }}
        >
          {protocols.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.layout})
            </option>
          ))}
        </select>
      </label>
      {/* A4-01: gated on a real override — see the isOverride prop. */}
      {isOverride && (
        <span className="protocol-override-note" title={t(language, 'protocolOverrideTitle')}>
          {t(language, 'protocolOverride')}
        </span>
      )}
    </span>
  );
}
