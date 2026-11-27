import { useEffect, useState } from 'react'
import './App.css'

const durationProcesses = [
  { id: 'traceAiTrimming', label: 'Trace AI – Trimming', group: 'Trace AI' },
  { id: 'traceAiTriage', label: 'Trace AI – Triage', group: 'Trace AI' },
  { id: 'traceAiAnnotation', label: 'Trace AI – Annotation', group: 'Trace AI' },
  { id: 'traceVla', label: 'Trace VLA' },
  { id: 'traceCapture', label: 'Trace Capture' },
  { id: 'atlasHousehold', label: 'Atlas Household' },
  { id: 'atlasCommercial', label: 'Atlas Commercial' },
  { id: 'globalLogic', label: 'Global Logic' },
  { id: 'claro', label: 'Claro' },
  { id: 'arcticVla', label: 'Arctic (VLA)' },
  { id: 'narrationDc', label: 'Narration (DC)' },
  { id: 'arcticSop', label: 'Arctic (SOP)' },
]

const sessionProcess = {
  id: 'traceAiGripperTriage',
  label: 'Trace AI – Gripper Triage',
  group: 'Trace AI',
}
const traceAiProcesses = [durationProcesses[0], durationProcesses[1], durationProcesses[2], sessionProcess]
const otherProcesses = durationProcesses.slice(3)
const STORAGE_KEY = 'monthly-operations-dashboard-v1'
const DURATION_PATTERN = /^\d{2,}:[0-5]\d:[0-5]\d$/
const COUNT_PATTERN = /^\d+$/

const getCurrentMonth = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const isValidDuration = value => {
  if (value === '') return true
  if (!DURATION_PATTERN.test(value)) return false
  const [hours, minutes, seconds] = value.split(':').map(Number)
  return Number.isSafeInteger(hours * 3600 + minutes * 60 + seconds)
}
const durationToSeconds = value => {
  if (!value || !isValidDuration(value)) return 0
  const [hours, minutes, seconds] = value.split(':').map(Number)
  return hours * 3600 + minutes * 60 + seconds
}
const secondsToDuration = value => {
  const seconds = Math.max(0, Math.floor(Number(value) || 0))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainingSeconds = seconds % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`
}
const formatNumber = value => Number(value || 0).toLocaleString('en-IN')

const migrateSavedData = parsed => {
  const source = parsed && typeof parsed === 'object' ? parsed : {}
  const oldTargets = source.targets || {}
  const oldDailyData = source.dailyData || {}
  if (source.schemaVersion === 2) {
    return {
      ...source,
      targets: source.targets || {},
      dailyData: source.dailyData || {},
      legacyData: source.legacyData || { targets: {}, dailyData: {} },
    }
  }

  const targets = {}
  const dailyData = {}
  const legacyData = {
    ...(source.legacyData || {}),
    targets: { ...(source.legacyData?.targets || {}), ...oldTargets },
    dailyData: { ...(source.legacyData?.dailyData || {}), ...oldDailyData },
  }

  for (const [month, monthTargets] of Object.entries(oldTargets)) {
    targets[month] = {}
    for (const process of durationProcesses.slice(3)) {
      const oldValue = monthTargets?.[process.label]
      if (typeof oldValue === 'string' && DURATION_PATTERN.test(oldValue)) {
        targets[month][process.id] = oldValue
      }
    }
  }

  for (const [month, entries] of Object.entries(oldDailyData)) {
    dailyData[month] = {}
    for (const [date, day] of Object.entries(entries || {})) {
      dailyData[month][date] = {}
      for (const process of durationProcesses.slice(3)) {
        const oldValue = day?.[process.label]
        if (typeof oldValue === 'string' && DURATION_PATTERN.test(oldValue)) {
          dailyData[month][date][process.id] = oldValue
        }
      }
    }
  }

  return { schemaVersion: 2, targets, dailyData, legacyData }
}

const loadSavedData = () => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return migrateSavedData(saved ? JSON.parse(saved) : {})
  } catch {
    return migrateSavedData({})
  }
}

function App() {
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonth)
  const [savedData, setSavedData] = useState(loadSavedData)
  const [drafts, setDrafts] = useState({})

  const monthTargets = savedData.targets?.[selectedMonth] || {}
  const monthEntries = savedData.dailyData?.[selectedMonth] || {}

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(savedData))
  }, [savedData])

  const updateTarget = (processId, value) => {
    setSavedData(previous => ({
      ...previous,
      schemaVersion: 2,
      targets: {
        ...previous.targets,
        [selectedMonth]: {
          ...previous.targets?.[selectedMonth],
          [processId]: value,
        },
      },
    }))
  }

  const updateDaily = (date, processId, value) => {
    setSavedData(previous => ({
      ...previous,
      schemaVersion: 2,
      dailyData: {
        ...previous.dailyData,
        [selectedMonth]: {
          ...previous.dailyData?.[selectedMonth],
          [date]: {
            ...previous.dailyData?.[selectedMonth]?.[date],
            [processId]: value,
          },
        },
      },
    }))
  }

  const durationTarget = durationProcesses.reduce(
    (sum, process) => sum + durationToSeconds(monthTargets[process.id]),
    0
  )
  const sessionTarget = Number(monthTargets[sessionProcess.id] || 0)
  const getProcessActual = processId =>
    Object.values(monthEntries).reduce(
      (sum, day) => sum + durationToSeconds(day?.[processId]),
      0
    )
  const getSessionActual = () =>
    Object.values(monthEntries).reduce(
      (sum, day) => sum + Number(day?.[sessionProcess.id] || 0),
      0
    )
  const durationActual = durationProcesses.reduce(
    (sum, process) => sum + getProcessActual(process.id),
    0
  )
  const sessionActual = getSessionActual()
  const durationAchievement = durationTarget ? (durationActual / durationTarget) * 100 : 0
  const sessionAchievement = sessionTarget ? (sessionActual / sessionTarget) * 100 : 0
  const durationRemaining = Math.max(durationTarget - durationActual, 0)
  const [year, month] = selectedMonth.split('-').map(Number)
  const totalDays = new Date(year, month, 0).getDate()
  const days = Array.from({ length: totalDays }, (_, index) => index + 1)
  const monthLabel = new Date(year, month - 1, 1).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  })

  const draftKey = (kind, date, processId) =>
    `${kind}:${selectedMonth}:${date || ''}:${processId}`
  const getInputValue = (kind, date, processId, savedValue) =>
    drafts[draftKey(kind, date, processId)] ?? savedValue ?? ''
  const clearDraft = key => {
    setDrafts(previous => {
      const next = { ...previous }
      delete next[key]
      return next
    })
  }

  const renderDurationInput = (kind, date, process) => {
    const key = draftKey(kind, date, process.id)
    const storedValue =
      kind === 'target' ? monthTargets[process.id] : monthEntries[date]?.[process.id]
    const value = getInputValue(kind, date, process.id, storedValue)
    const valid = isValidDuration(value)
    const update = kind === 'target' ? updateTarget : (id, next) => updateDaily(date, id, next)
    return (
      <>
        <input
          id={kind === 'target' ? `target-${process.id}` : `daily-${date}-${process.id}`}
          type="text"
          inputMode="text"
          placeholder="HH:MM:SS"
          aria-label={`${process.label} ${kind === 'target' ? 'monthly target' : 'daily actual'} duration`}
          aria-invalid={!valid}
          value={value}
          onChange={event => {
            const next = event.target.value
            setDrafts(previous => ({ ...previous, [key]: next }))
            if (isValidDuration(next)) update(process.id, next)
          }}
          onBlur={() => {
            if (!valid) clearDraft(key)
          }}
        />
        {!valid && <span className="input-error">Use HH:MM:SS (minutes and seconds 00–59).</span>}
      </>
    )
  }

  const renderSessionInput = (kind, date) => {
    const key = draftKey(kind, date, sessionProcess.id)
    const storedValue =
      kind === 'target'
        ? monthTargets[sessionProcess.id]
        : monthEntries[date]?.[sessionProcess.id]
    const value = getInputValue(kind, date, sessionProcess.id, storedValue)
    const valid = value === '' || (COUNT_PATTERN.test(String(value)) && Number.isSafeInteger(Number(value)))
    const update = kind === 'target' ? updateTarget : (id, next) => updateDaily(date, id, next)
    return (
      <>
        <input
          id={kind === 'target' ? `target-${sessionProcess.id}` : `daily-${date}-${sessionProcess.id}`}
          type="text"
          inputMode="numeric"
          placeholder="0"
          aria-label={`${sessionProcess.label} ${kind === 'target' ? 'monthly target' : 'daily actual'} sessions`}
          aria-invalid={!valid}
          value={value}
          onChange={event => {
            const next = event.target.value
            setDrafts(previous => ({ ...previous, [key]: next }))
            if (next === '' || (COUNT_PATTERN.test(next) && Number.isSafeInteger(Number(next)))) {
              update(sessionProcess.id, next)
            }
          }}
          onBlur={() => {
            if (!valid) clearDraft(key)
          }}
        />
        {!valid && <span className="input-error">Enter a whole number of sessions.</span>}
      </>
    )
  }

  const legacyValueCount = Object.values(savedData.legacyData?.targets || {}).reduce(
    (sum, monthData) => sum + Object.keys(monthData || {}).length,
    0
  ) + Object.values(savedData.legacyData?.dailyData || {}).reduce(
    (sum, monthData) =>
      sum + Object.values(monthData || {}).reduce(
        (daySum, day) => daySum + Object.keys(day || {}).length,
        0
      ),
    0
  )

  const getDailyDuration = date =>
    durationProcesses.reduce(
      (sum, process) => sum + durationToSeconds(monthEntries[date]?.[process.id]),
      0
    )
  const getDailySessions = date => Number(monthEntries[date]?.[sessionProcess.id] || 0)

  const performanceRow = process => {
    const isSession = process.id === sessionProcess.id
    const target = isSession ? sessionTarget : durationToSeconds(monthTargets[process.id])
    const actual = isSession ? sessionActual : getProcessActual(process.id)
    const percent = target ? (actual / target) * 100 : 0
    const format = isSession ? formatNumber : secondsToDuration

    return (
      <div className="performance-row" key={process.id}>
        <div className="performance-heading">
          <strong>{process.label}</strong>
          <span>{isSession ? 'Sessions' : 'Duration'}</span>
        </div>
        <div className="performance-metrics">
          <div><span>Target</span><strong>{format(target)}</strong></div>
          <div><span>Actual</span><strong>{format(actual)}</strong></div>
          <div><span>Achievement</span><strong>{percent.toFixed(1)}%</strong></div>
          <div>
            <span>Remaining</span>
            <strong>{format(Math.max(target - actual, 0))}</strong>
          </div>
        </div>
        <div
          className="progress-track"
          role="progressbar"
          aria-label={`${process.label} achievement`}
          aria-valuenow={Math.min(percent, 100)}
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <div
            className={`progress-fill ${percent >= 100 ? 'complete' : ''}`}
            style={{ width: `${Math.min(percent, 100)}%` }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <header className="top-header">
        <div className="header-content">
          <div className="brand-block">
            <div className="brand-icon">OP</div>
            <div>
              <h1>Monthly Operations Dashboard</h1>
              <p>Production overview, targets and daily performance</p>
            </div>
          </div>
          <div className="month-picker">
            <label htmlFor="report-month">Reporting Month</label>
            <input
              id="report-month"
              type="month"
              value={selectedMonth}
              onChange={event => setSelectedMonth(event.target.value)}
            />
          </div>
        </div>
      </header>

      <main className="dashboard-content">
        <div className="welcome-row">
          <div>
            <h2>{monthLabel} Overview</h2>
            <p>Monitor monthly targets and production progress across processes.</p>
          </div>
          <span className="saved-indicator"><span className="saved-dot" />Auto-saving enabled</span>
        </div>

        {legacyValueCount > 0 && (
          <p className="legacy-notice">
            {formatNumber(legacyValueCount)} previous-format value(s) are retained in browser storage. Only values already in HH:MM:SS format were migrated into duration totals.
          </p>
        )}

        <section className="summary-grid" aria-label="Monthly summary">
          <SummaryCard label="Total Monthly Duration Target" value={secondsToDuration(durationTarget)} note="Planned duration across all time-based processes" icon="◎" />
          <SummaryCard label="Total Completed Duration" value={secondsToDuration(durationActual)} note="Completed duration this month" icon="✓" />
          <SummaryCard label="Overall Duration Achievement" value={`${durationAchievement.toFixed(1)}%`} note="Completed duration versus target" icon="↗" progress={durationAchievement} />
          <SummaryCard label="Remaining Duration Target" value={secondsToDuration(durationRemaining)} note="Duration remaining to target" icon="◷" />
          <SummaryCard label="Gripper Triage Sessions Target" value={formatNumber(sessionTarget)} note="Target session count" icon="◎" />
          <SummaryCard label="Completed Gripper Triage Sessions" value={formatNumber(sessionActual)} note="Sessions completed this month" icon="✓" />
          <SummaryCard label="Gripper Triage Achievement" value={`${sessionAchievement.toFixed(1)}%`} note="Completed sessions versus target" icon="↗" progress={sessionAchievement} />
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Monthly Process Targets</h2>
              <p>Set duration and session targets separately for {monthLabel}.</p>
            </div>
            <span className="section-tag">13 Targets</span>
          </div>

          <div className="target-section">
            <div className="subsection-heading">
              <div><h3>Trace AI</h3><p>Three duration targets and one session-count target</p></div>
              <span className="target-total">Duration total: {secondsToDuration(traceAiProcesses.slice(0, 3).reduce((sum, process) => sum + durationToSeconds(monthTargets[process.id]), 0))}</span>
            </div>
            <div className="target-grid trace-ai-grid">
              {traceAiProcesses.map(process => {
                const isSession = process.id === sessionProcess.id
                return (
                  <div className="target-item" key={process.id}>
                    <label htmlFor={`target-${process.id}`}>{process.label.replace('Trace AI – ', '')}</label>
                    <div className="unit-input">
                      {isSession ? renderSessionInput('target') : renderDurationInput('target', null, process)}
                      <span className="unit-label">{isSession ? 'Sessions' : 'Duration'}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="target-section">
            <div className="subsection-heading">
              <div><h3>Other Processes</h3><p>All targets use HH:MM:SS duration</p></div>
              <span className="target-total">Duration total: {secondsToDuration(otherProcesses.reduce((sum, process) => sum + durationToSeconds(monthTargets[process.id]), 0))}</span>
            </div>
            <div className="target-grid">
              {otherProcesses.map(process => (
                <div className="target-item" key={process.id}>
                  <label htmlFor={`target-${process.id}`}>{process.label}</label>
                  <div className="unit-input">
                    {renderDurationInput('target', null, process)}
                    <span className="unit-label">Duration</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="monthly-total-line">
            <span>Total monthly duration target</span>
            <strong>{secondsToDuration(durationTarget)}</strong>
            <span className="sessions-total">Gripper Triage: {formatNumber(sessionTarget)} sessions</span>
          </div>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Daily Production Entry</h2>
              <p>Enter actual duration in HH:MM:SS and Gripper Triage as whole sessions.</p>
            </div>
          </div>
          <div className="table-info">
            <span>Month: <strong>{monthLabel}</strong></span>
            <span>{totalDays} days</span>
          </div>
          <div className="table-wrap">
            <table className="daily-table">
              <thead>
                <tr className="group-header">
                  <th className="sticky-date" rowSpan="2">Date</th>
                  <th colSpan="3">Trace AI — Duration</th>
                  <th rowSpan="2">Gripper Triage<br />(Sessions)</th>
                  <th colSpan={otherProcesses.length}>Other Processes — Duration</th>
                  <th className="sticky-duration-total" rowSpan="2">Daily Duration Total</th>
                  <th className="sticky-session-total" rowSpan="2">Daily Sessions Total</th>
                </tr>
                <tr>
                  {traceAiProcesses.slice(0, 3).map(process => <th key={process.id}>{process.label.replace('Trace AI – ', '')}</th>)}
                  {otherProcesses.map(process => <th key={process.id}>{process.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {days.map(day => {
                  const date = `${selectedMonth}-${String(day).padStart(2, '0')}`
                  return (
                    <tr key={date}>
                      <td className="sticky-date date-cell">{String(day).padStart(2, '0')}</td>
                      {traceAiProcesses.slice(0, 3).map(process => (
                        <td key={process.id}>{renderDurationInput('daily', date, process)}</td>
                      ))}
                      <td>{renderSessionInput('daily', date)}</td>
                      {otherProcesses.map(process => (
                        <td key={process.id}>{renderDurationInput('daily', date, process)}</td>
                      ))}
                      <td className="sticky-duration-total total-cell">{secondsToDuration(getDailyDuration(date))}</td>
                      <td className="sticky-session-total total-cell">{formatNumber(getDailySessions(date))}</td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td className="sticky-date">Monthly Total</td>
                  {traceAiProcesses.slice(0, 3).map(process => (
                    <td key={process.id} className="total-cell">{secondsToDuration(getProcessActual(process.id))}</td>
                  ))}
                  <td className="total-cell">{formatNumber(sessionActual)}</td>
                  {otherProcesses.map(process => (
                    <td key={process.id} className="total-cell">{secondsToDuration(getProcessActual(process.id))}</td>
                  ))}
                  <td className="sticky-duration-total total-cell">{secondsToDuration(durationActual)}</td>
                  <td className="sticky-session-total total-cell">{formatNumber(sessionActual)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="table-footer-note">Scroll horizontally to view all processes. Duration and session totals are calculated separately and saved automatically.</p>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Process Performance</h2>
              <p>Monthly target, actual, achievement and remaining for every process.</p>
            </div>
          </div>
          <div className="performance-list">
            <div className="performance-group">
              <h3>Trace AI</h3>
              {traceAiProcesses.map(performanceRow)}
            </div>
            <div className="performance-group">
              <h3>Other Processes</h3>
              {otherProcesses.map(performanceRow)}
            </div>
          </div>
        </section>

        <footer className="dashboard-footer">
          Monthly Operations Dashboard <span>•</span> Data saved in this browser
        </footer>
      </main>
    </div>
  )
}

function SummaryCard({ label, value, note, icon, progress }) {
  return (
    <div className="summary-card">
      <div className="card-top">
        <span className="card-label">{label}</span>
        <span className="card-icon">{icon}</span>
      </div>
      <strong>{value}</strong>
      <p>{note}</p>
      {progress !== undefined && (
        <div className="mini-progress">
          <div style={{ width: `${Math.min(progress, 100)}%` }} />
        </div>
      )}
    </div>
  )
}

export default App
