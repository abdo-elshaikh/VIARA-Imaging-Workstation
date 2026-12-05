import csv
import json
import pathlib
import re

w3_logs = pathlib.Path(r'D:\VIARA-Imaging-Workstation\VIARA_INDEPENDENT_AUDIT\15-remediation\wave3\evidence\soaks')
w3b = pathlib.Path(r'D:\VIARA-Imaging-Workstation\VIARA_INDEPENDENT_AUDIT\15-remediation\wave3b')

runs = [
    ('30m_mpr', 'MPR', w3_logs / 'soak_30m_mpr.json'),
    ('30m_nonmpr', 'Non-MPR', w3_logs / 'soak_30m_nonmpr.json'),
    ('60m_mpr', 'MPR', w3_logs / 'soak_60m_mpr.json'),
    ('120m_mpr', 'MPR', w3_logs / 'soak_120m_mpr.json'),
]

summary = {}
rows = []
for run_id, mode, fp in runs:
    d = json.loads(fp.read_text(encoding='utf-8'))
    for req in (
        'soakSecondsConfigured',
        'elapsedSec',
        'totalLoops',
        'baseline',
        'finalSample',
        'acceptancePassed',
        'consoleSeverityCounts',
        'consoleWarningTypeCounts',
    ):
        if req not in d or d[req] is None:
            raise ValueError(f'{run_id} missing required field: {req}')
    base_mb = d['baseline']['usedMB']
    final_mb = d['finalSample']['usedMB']
    slope = d.get('steadyStateSlopeMbPerLoop')
    if slope is None:
        raise ValueError(f'{run_id} missing required field: steadyStateSlopeMbPerLoop')
    avg_mpr = d.get('avgMprSwitchMs', 0)
    page_err = d.get('pageErrorCount', 0)
    con_err = d['consoleSeverityCounts'].get('error', 0)
    acc = 'PASS' if d['acceptancePassed'] else 'FAIL'
    summary[run_id] = {
        'mode': mode,
        'soakSecondsConfigured': d['soakSecondsConfigured'],
        'elapsedSec': d['elapsedSec'],
        'totalLoops': d['totalLoops'],
        'baselineUsedMB': base_mb,
        'finalUsedMB': final_mb,
        'steadyStateSlopeMBPerLoop': slope,
        'avgMprSwitchMs': avg_mpr,
        'pageErrors': page_err,
        'consoleErrors': con_err,
        'consoleSeverityCounts': d['consoleSeverityCounts'],
        'consoleWarningTypeCounts': d['consoleWarningTypeCounts'],
        'acceptancePassed': d['acceptancePassed'],
        'note': 'Historical Wave 3 run executed on dirty worktree; source manifest matched.',
    }
    rows.append([
        run_id, mode, d['soakSecondsConfigured'], d['elapsedSec'], d['totalLoops'],
        base_mb, final_mb, slope, avg_mpr, page_err, con_err, acc,
    ])

(w3b / 'WAVE3B_EXTENDED_SOAK_RESULTS.json').write_text(json.dumps(summary, indent=2) + '\n', encoding='utf-8')
with (w3b / 'WAVE3B_RUNTIME_ACCEPTANCE_MATRIX.csv').open('w', encoding='utf-8', newline='') as f:
    w = csv.writer(f)
    w.writerow([
        'RunID', 'Mode', 'ConfiguredSeconds', 'ElapsedSeconds', 'CompletedLoops',
        'BaselineHeapMB', 'FinalHeapMB', 'SteadyStateSlopeMBPerLoop', 'AvgMprSwitchMs',
        'PageErrors', 'ConsoleErrors', 'Acceptance',
    ])
    w.writerows(rows)

print('Generated WAVE3B_EXTENDED_SOAK_RESULTS.json and WAVE3B_RUNTIME_ACCEPTANCE_MATRIX.csv:', len(rows), 'runs')
