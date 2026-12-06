import { useEffect, useMemo, useState } from 'react';
import type { DesktopBridge, DesktopRisSessionInfo } from '../lib/desktopBridge';

interface DesktopBurnModalProps {
  open: boolean;
  onClose: () => void;
  bridge: DesktopBridge;
  session: DesktopRisSessionInfo;
}

interface OpticalDrive {
  id: string;
  driveLetterOrDevice: string;
  displayName: string;
  supportsWrite: boolean;
  mediaLoaded: boolean;
  mediaType: string;
  mediaBlank: boolean;
  mediaWritable: boolean;
  freeBytes: number;
  totalBytes: number;
  supportedWriteSpeeds: number[];
  accessWarning?: string;
}

interface MediaSeriesItem {
  seriesInstanceUid: string;
  seriesNumber?: number | null;
  modality?: string;
  seriesDescription?: string;
  instanceCount: number;
  estimatedBytes: number;
}

interface MediaStudyItem {
  examId: string;
  orderNumber: string;
  studyInstanceUid: string;
  examTypeName: string;
  modality: string;
  reportFinalized: boolean;
  series: MediaSeriesItem[];
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export default function DesktopBurnModal({ open, onClose, bridge, session }: DesktopBurnModalProps) {
  const [lang, setLang] = useState<'en' | 'ar'>('en');
  const isAr = lang === 'ar';
  const [drives, setDrives] = useState<OpticalDrive[]>([]);
  const [driveWarning, setDriveWarning] = useState<string>('');
  const [studies, setStudies] = useState<MediaStudyItem[]>([]);
  const [reportFinalized, setReportFinalized] = useState<boolean>(session.studyContext.reportLocked);
  const [selectedSeries, setSelectedSeries] = useState<Record<string, boolean>>({});
  const [targetMode, setTargetMode] = useState<'disc' | 'iso' | 'usb' | 'folder'>('iso');
  const [mediaType, setMediaType] = useState<'CD-R' | 'DVD-R' | 'DVD+R' | 'DVD-RW' | 'BD-R' | 'ISO' | 'USB' | 'FOLDER'>('DVD-R');
  const [selectedDriveId, setSelectedDriveId] = useState<string>('');
  const [writeSpeed, setWriteSpeed] = useState<number>(0);
  const [copies, setCopies] = useState<number>(1);
  const [includePortableViewer, setIncludePortableViewer] = useState<boolean>(true);
  const [includePdfReport, setIncludePdfReport] = useState<boolean>(false);
  const [verifyAfterBurn, setVerifyAfterBurn] = useState<boolean>(true);
  const [deidentifyForTeaching, setDeidentifyForTeaching] = useState<boolean>(false);
  const [confirmIdentifiablePhi, setConfirmIdentifiablePhi] = useState<boolean>(false);
  const [outputPath, setOutputPath] = useState<string>('');
  const [activeJob, setActiveJob] = useState<Record<string, unknown> | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);

  const refreshHardwareAndContext = async () => {
    setErrorMsg('');
    try {
      const [drvRes, ctxRes] = await Promise.all([
        bridge.mediaListDrives?.() ?? Promise.resolve({ supported: false, drives: [], warning: 'Burner bridge unavailable' }),
        bridge.mediaGetExamContext?.(session.examId) ?? Promise.resolve({ ok: false, statusCode: 500, data: undefined }),
      ]);
      const foundDrives = (drvRes.drives || []) as unknown as OpticalDrive[];
      setDrives(foundDrives);
      setDriveWarning(drvRes.warning || '');
      if (foundDrives.length > 0 && !selectedDriveId) {
        setSelectedDriveId(foundDrives[0].id);
        setTargetMode('disc');
      }
      if (ctxRes.ok && ctxRes.data) {
        const stList = (ctxRes.data.studies || []) as MediaStudyItem[];
        setStudies(stList);
        const examInfo = ctxRes.data.exam as { reportFinalized?: boolean } | undefined;
        setReportFinalized(Boolean(examInfo?.reportFinalized));
        const initSel: Record<string, boolean> = {};
        for (const st of stList) {
          if (st.examId === session.examId) {
            for (const s of st.series) initSel[s.seriesInstanceUid] = true;
          }
        }
        setSelectedSeries(initSel);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!open) return;
    void refreshHardwareAndContext();
    const unsub = bridge.onMediaJobUpdated?.((job) => {
      setActiveJob(job);
      const st = String(job.status || '');
      if (['COMPLETED', 'FAILED', 'CANCELLED', 'VERIFICATION_FAILED', 'MEDIA_REQUIRED'].includes(st)) {
        setBusy(false);
      }
    });
    return () => { unsub?.(); };
  }, [open, session.examId]);

  const totals = useMemo(() => {
    let instances = 0;
    let bytes = 0;
    const seriesUids: string[] = [];
    const studyUids = new Set<string>();
    for (const st of studies) {
      for (const s of st.series) {
        if (selectedSeries[s.seriesInstanceUid]) {
          instances += s.instanceCount;
          bytes += s.estimatedBytes;
          seriesUids.push(s.seriesInstanceUid);
          studyUids.add(st.studyInstanceUid);
        }
      }
    }
    const viewerOverhead = includePortableViewer ? 10 * 1024 * 1024 : 0;
    const reportOverhead = includePdfReport ? 512 * 1024 : 0;
    return { instances, bytes: bytes + viewerOverhead + reportOverhead, seriesUids, studyUids: [...studyUids] };
  }, [studies, selectedSeries, includePortableViewer, includePdfReport]);

  if (!open) return null;

  const selectedDrive = drives.find((d) => d.id === selectedDriveId) || null;

  const handleChooseOutput = async () => {
    if (targetMode === 'disc') return;
    const picked = await bridge.mediaChooseOutputPath?.(
      targetMode,
      `VIARA_${session.studyContext.accession || 'STUDY'}.iso`,
    );
    if (picked) setOutputPath(picked);
  };

  const handleStart = async () => {
    setErrorMsg('');
    if (!deidentifyForTeaching && !confirmIdentifiablePhi) {
      setErrorMsg(isAr ? 'يرجى تأكيد تصدير البيانات الطبية التعريفية قبل البدء.' : 'Please confirm identifiable patient PHI export before proceeding.');
      return;
    }
    if (targetMode !== 'disc' && !outputPath) {
      setErrorMsg(isAr ? 'يرجى اختيار مجلد أو مسار ملف ISO أولاً.' : 'Please select an ISO output file or target folder first.');
      return;
    }
    if (targetMode === 'disc' && !selectedDriveId) {
      setErrorMsg(isAr ? 'لا يوجد ناسخ أقراص متصل.' : 'No optical recorder selected.');
      return;
    }
    setBusy(true);
    try {
      const effectiveMediaType = targetMode === 'iso' ? 'ISO' : targetMode === 'usb' ? 'USB' : targetMode === 'folder' ? 'FOLDER' : mediaType;
      const result = await bridge.mediaStartExport?.({
        examId: session.examId,
        studyInstanceUids: totals.studyUids.length ? totals.studyUids : session.studyInstanceUids,
        selectedSeriesUids: totals.seriesUids,
        mediaType: effectiveMediaType,
        targetMode,
        driveId: targetMode === 'disc' ? selectedDriveId : undefined,
        writeSpeed,
        outputPath: targetMode === 'disc' ? undefined : outputPath,
        copies,
        includePortableViewer,
        includePdfReport: includePdfReport && reportFinalized,
        verifyAfterBurn,
        deidentifyForTeaching,
        confirmIdentifiablePhi,
      });
      if (result) setActiveJob(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="desktop-burn-modal"
      dir={isAr ? 'rtl' : 'ltr'}
      style={{
        position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(2, 6, 23, 0.84)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif', color: '#e2e8f0',
      }}
    >
      <div style={{ width: '100%', maxWidth: '760px', maxHeight: '90vh', overflowY: 'auto', background: '#0f172a', border: '1px solid #334155', borderRadius: '14px', padding: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #1e293b', paddingBottom: '12px', marginBottom: '14px' }}>
          <div>
            <div style={{ fontSize: '16px', fontWeight: 700, color: '#34d399' }}>
              {isAr ? 'حرق القرص الطبي وتصدير وسائط DICOM' : 'VIARA DICOM Media Export & Burn to Disc'}
            </div>
            <div style={{ fontSize: '12px', color: '#94a3b8' }}>
              {session.studyContext.accession || session.examId} · MRN {session.patientIdentity.mrn || '—'} · {totals.instances} {isAr ? 'صورة' : 'instances'} · ~{fmtBytes(totals.bytes)}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" onClick={() => setLang(isAr ? 'en' : 'ar')} style={{ background: '#1e293b', color: '#cbd5e1', border: '1px solid #334155', borderRadius: '6px', padding: '4px 10px', cursor: 'pointer', fontSize: '12px' }}>
              {isAr ? 'English' : 'العربية'}
            </button>
            <button type="button" onClick={onClose} style={{ background: '#334155', color: '#fff', border: 'none', borderRadius: '6px', padding: '4px 10px', cursor: 'pointer', fontSize: '12px' }}>
              ✕
            </button>
          </div>
        </div>

        {/* Target mode selector */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', marginBottom: '14px' }}>
          {([
            ['disc', isAr ? 'حرق CD/DVD/BD' : 'Burn Optical Disc'],
            ['iso', isAr ? 'إنشاء ملف ISO' : 'Create ISO Image'],
            ['usb', isAr ? 'تصدير إلى USB' : 'Export to USB'],
            ['folder', isAr ? 'تصدير لمجلد' : 'Export to Folder'],
          ] as const).map(([m, label]) => (
            <button
              key={m}
              type="button"
              data-testid={`desktop-burn-mode-${m}`}
              onClick={() => setTargetMode(m)}
              style={{
                padding: '8px', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: 600,
                background: targetMode === m ? '#059669' : '#1e293b',
                color: targetMode === m ? '#fff' : '#cbd5e1',
                border: targetMode === m ? '1px solid #34d399' : '1px solid #334155',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Optical drive hardware detection */}
        {targetMode === 'disc' && (
          <div style={{ background: '#0b1220', border: '1px solid #1e293b', borderRadius: '10px', padding: '12px', marginBottom: '12px', fontSize: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
              <strong>{isAr ? 'محرك الأقراص الضوئية (العتاد الفعلي)' : 'Optical Recorder (Hardware Capabilities)'}</strong>
              <button type="button" onClick={() => void refreshHardwareAndContext()} style={{ background: '#1e293b', color: '#34d399', border: '1px solid #334155', borderRadius: '6px', padding: '2px 8px', cursor: 'pointer', fontSize: '11px' }}>
                {isAr ? 'تحديث' : 'Refresh'}
              </button>
            </div>
            {drives.length === 0 ? (
              <div style={{ color: '#fbbf24' }}>{driveWarning || (isAr ? 'لم يتم اكتشاف ناسخ أقراص ضوئية. استخدم ISO أو USB.' : 'No optical recorder detected. Use ISO Image, USB, or Folder export.')}</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <select value={selectedDriveId} onChange={(e) => setSelectedDriveId(e.target.value)} style={{ background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: '6px', padding: '6px' }}>
                  {drives.map((d) => (
                    <option key={d.id} value={d.id}>{d.displayName} — {d.mediaLoaded ? `${d.mediaType} (${fmtBytes(d.freeBytes)} free)` : 'No disc'}</option>
                  ))}
                </select>
                <select value={mediaType} onChange={(e) => setMediaType(e.target.value as typeof mediaType)} style={{ background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: '6px', padding: '6px' }}>
                  {(['CD-R', 'DVD-R', 'DVD+R', 'DVD-RW', 'BD-R'] as const).map((mt) => <option key={mt} value={mt}>{mt}</option>)}
                </select>
                {selectedDrive && (
                  <div style={{ gridColumn: '1 / -1', color: selectedDrive.mediaWritable ? '#34d399' : '#fbbf24' }}>
                    {selectedDrive.mediaLoaded
                      ? `Media: ${selectedDrive.mediaType} · Blank: ${selectedDrive.mediaBlank ? 'Yes' : 'No'} · Capacity: ${fmtBytes(selectedDrive.freeBytes)}`
                      : 'Insert a blank writable disc into the selected recorder'}
                  </div>
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span>{isAr ? 'السرعة:' : 'Write Speed:'}</span>
                  <select value={writeSpeed} onChange={(e) => setWriteSpeed(Number(e.target.value))} style={{ background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: '6px', padding: '4px' }}>
                    <option value={0}>{isAr ? 'تلقائي آمن' : 'Auto (Safe)'}</option>
                    {(selectedDrive?.supportedWriteSpeeds || []).map((sp) => (
                      <option key={sp} value={sp}>{sp} sectors/s</option>
                    ))}
                  </select>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span>{isAr ? 'النسخ:' : 'Copies:'}</span>
                  <input type="number" min={1} max={10} value={copies} onChange={(e) => setCopies(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} style={{ width: '64px', background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: '6px', padding: '4px' }} />
                </label>
              </div>
            )}
          </div>
        )}

        {targetMode !== 'disc' && (
          <div style={{ background: '#0b1220', border: '1px solid #1e293b', borderRadius: '10px', padding: '12px', marginBottom: '12px', fontSize: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <strong>{isAr ? 'المسار:' : 'Destination:'}</strong> {outputPath || (isAr ? 'لم يتم الاختيار بعد' : 'Not selected yet')}
            </div>
            <button type="button" data-testid="desktop-burn-choose-output" onClick={() => void handleChooseOutput()} style={{ background: '#2563eb', color: '#fff', border: 'none', borderRadius: '6px', padding: '6px 12px', cursor: 'pointer', fontSize: '12px', flexShrink: 0 }}>
              {isAr ? 'اختيار المسار...' : 'Choose Location...'}
            </button>
          </div>
        )}

        {/* Study & Series selection */}
        {studies.length > 0 && (
          <div style={{ background: '#0b1220', border: '1px solid #1e293b', borderRadius: '10px', padding: '12px', marginBottom: '12px', fontSize: '12px', maxHeight: '140px', overflowY: 'auto' }}>
            <div style={{ fontWeight: 600, marginBottom: '6px' }}>{isAr ? 'الدراسات والسلاسل المحددة (نفس المريض فقط)' : 'Authorized Studies & Series (Same Patient Only)'}</div>
            {studies.map((st) => (
              <div key={st.studyInstanceUid} style={{ marginBottom: '6px' }}>
                <div style={{ color: '#94a3b8', fontSize: '11px' }}>{st.orderNumber} · {st.modality} · {st.examTypeName}</div>
                {st.series.map((s) => (
                  <label key={s.seriesInstanceUid} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedSeries[s.seriesInstanceUid])}
                      onChange={(e) => setSelectedSeries((prev) => ({ ...prev, [s.seriesInstanceUid]: e.target.checked }))}
                    />
                    <span>#{s.seriesNumber ?? '—'} {s.seriesDescription || s.modality} ({s.instanceCount} imgs · {fmtBytes(s.estimatedBytes)})</span>
                  </label>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* Options & Privacy Confirmation */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '12px', marginBottom: '12px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input type="checkbox" checked={includePortableViewer} onChange={(e) => setIncludePortableViewer(e.target.checked)} />
            <span>{isAr ? 'تضمين عارض VIARA المحمول بدون إنترنت' : 'Include Offline VIARA Portable Viewer'}</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', opacity: reportFinalized ? 1 : 0.55 }}>
            <input type="checkbox" disabled={!reportFinalized} checked={includePdfReport && reportFinalized} onChange={(e) => setIncludePdfReport(e.target.checked)} />
            <span>{isAr ? 'تضمين تقرير PDF المعتمد' : 'Include Finalized PDF Report'}{!reportFinalized ? ' (Not finalized)' : ''}</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input type="checkbox" checked={verifyAfterBurn} onChange={(e) => setVerifyAfterBurn(e.target.checked)} />
            <span>{isAr ? 'التحقق من القراءة والهاش SHA-256 بعد الكتابة' : 'Verify read-back & SHA-256 after write'}</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input type="checkbox" checked={deidentifyForTeaching} onChange={(e) => setDeidentifyForTeaching(e.target.checked)} />
            <span>{isAr ? 'إزالة الهوية (تصدير تعليمي/بحثي)' : 'De-identify for teaching/research'}</span>
          </label>
        </div>

        {!deidentifyForTeaching && (
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', background: '#451a03', border: '1px solid #b45309', borderRadius: '8px', padding: '10px', fontSize: '12px', color: '#fde68a', marginBottom: '12px' }}>
            <input type="checkbox" data-testid="desktop-burn-phi-confirm" checked={confirmIdentifiablePhi} onChange={(e) => setConfirmIdentifiablePhi(e.target.checked)} />
            <span>
              {isAr
                ? 'أؤكد تصدير بيانات المريض الطبية التعريفية على وسائط قابلة للإزالة وفق سياسة الخصوصية.'
                : 'I confirm authorized export of identifiable patient medical data onto removable media under facility privacy policy.'}
            </span>
          </label>
        )}

        {errorMsg && (
          <div style={{ background: '#450a0a', border: '1px solid #dc2626', color: '#fecaca', borderRadius: '8px', padding: '8px 12px', fontSize: '12px', marginBottom: '12px' }}>
            {errorMsg}
          </div>
        )}

        {activeJob && (
          <div data-testid="desktop-burn-job-status" style={{ background: '#0b1220', border: '1px solid #334155', borderRadius: '8px', padding: '10px', fontSize: '12px', marginBottom: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
              <strong>Status: {String(activeJob.status || '')}</strong>
              <span>{String(activeJob.progressPercent ?? 0)}%</span>
            </div>
            <div style={{ height: '6px', background: '#1e293b', borderRadius: '4px', overflow: 'hidden', marginBottom: '6px' }}>
              <div style={{ width: `${Number(activeJob.progressPercent || 0)}%`, height: '100%', background: activeJob.status === 'COMPLETED' ? '#10b981' : '#3b82f6' }} />
            </div>
            <div style={{ color: '#94a3b8' }}>{String(activeJob.statusMessage || '')}</div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          {busy && Boolean(activeJob?.localJobId) && (
            <button type="button" onClick={() => void bridge.mediaCancelExport?.(String(activeJob?.localJobId || ''))} style={{ background: '#7f1d1d', color: '#fff', border: 'none', borderRadius: '8px', padding: '8px 14px', cursor: 'pointer', fontSize: '12px', fontWeight: 600 }}>
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
          )}
          <button type="button" onClick={onClose} style={{ background: '#1e293b', color: '#cbd5e1', border: '1px solid #334155', borderRadius: '8px', padding: '8px 14px', cursor: 'pointer', fontSize: '12px' }}>
            {isAr ? 'إغلاق' : 'Close'}
          </button>
          <button
            type="button"
            disabled={busy || totals.instances === 0}
            data-testid="desktop-burn-start-btn"
            onClick={() => void handleStart()}
            style={{ background: busy ? '#475569' : '#059669', color: '#fff', border: 'none', borderRadius: '8px', padding: '8px 16px', cursor: busy ? 'not-allowed' : 'pointer', fontSize: '12px', fontWeight: 700 }}
          >
            {busy ? (isAr ? 'جاري التنفيذ...' : 'Working...') : (isAr ? 'بدء التصدير والحرق' : 'Start Export / Burn')}
          </button>
        </div>
      </div>
    </div>
  );
}
