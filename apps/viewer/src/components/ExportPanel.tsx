/**
 * ExportPanel.tsx — PNG export panel (Milestone F5).
 *
 * Presentation only: it renders the derivation metadata lines, the
 * non-diagnostic label, and a download button. It does NOT capture
 * the canvas itself — the coordinator wires the actual canvas capture
 * and hands the resulting download handler in as `onDownload`
 * (see the F4/F5 delivery report). The button is disabled whenever
 * there is no image to export, so an empty viewport can never
 * produce a blank PNG presented as an image.
 */

import Icon from './Icon';

export interface ExportPanelProps {
  /** Derivation metadata lines from `buildExportMetadata` (one field per line). */
  metadata: string;
  /** Exact non-diagnostic label from `exportLabel()`. */
  label: string;
  /** Called when the user clicks Download; the coordinator performs the canvas capture here. */
  onDownload: () => void;
  /** True when there is no image in the viewport (export refused). */
  disabled: boolean;
  /** Explicit refusal reason shown when disabled, e.g. "No image loaded in this viewport." */
  reason?: string;
}

export default function ExportPanel({ metadata, label, onDownload, disabled, reason }: ExportPanelProps) {
  const lines = metadata.split('\n').filter((line) => line.trim() !== '');
  return (
    <div>
      <h2>Export PNG</h2>
      <p className="non-diagnostic-label">{label}</p>
      <table className="meta-table">
        <tbody>
          {lines.map((line) => {
            const sep = line.indexOf(': ');
            const key = sep >= 0 ? line.slice(0, sep) : line;
            const value = sep >= 0 ? line.slice(sep + 2) : '';
            return (
              <tr key={key}>
                <th>{key}</th>
                <td className="ltr">{value}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {disabled && reason ? <p className="empty-note">{reason}</p> : null}
      <button type="button" onClick={onDownload} disabled={disabled} title="Download a PNG of the current viewport">
        <Icon name="download" />
        <span>Download PNG</span>
      </button>
    </div>
  );
}
