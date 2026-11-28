import { useCallback, useEffect, useState } from 'react'
import companyLogo from './assets/descrew-logo.png'
import {
  getDashboardRole,
  importSavedData,
  listDashboardUsers,
  loadSharedData,
  saveDailyEntry,
  saveTarget,
  setDashboardUserRole,
} from './lib/sharedData'
import { supabase, supabaseConfigError } from './lib/supabase'
import './App.css'

const traceAiDurationProcesses = [
  { id: 'traceAiTrimming', label: 'Trace AI – Trimming', group: 'Trace AI' },
  { id: 'traceAiAnnotation', label: 'Trace AI – Annotation', group: 'Trace AI' },
]

const additionalProcesses = [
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

const sessionProcesses = [
  { id: 'traceAiTriage', label: 'Trace AI – Triage', group: 'Trace AI' },
  { id: 'traceAiGripperTriage', label: 'Trace AI – Gripper Triage', group: 'Trace AI' },
]
const traceAiProcesses = [
  traceAiDurationProcesses[0],
  sessionProcesses[0],
  traceAiDurationProcesses[1],
  sessionProcesses[1],
]
const durationProcesses = [...traceAiDurationProcesses, ...additionalProcesses]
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
const formatAccessError = error => {
  const message = error?.message || String(error)
  return error?.code === '42501' || /row-level security|permission denied/i.test(message)
    ? `Access denied: ${message}`
    : message
}
const countSavedValues = data =>
  Object.values(data.targets || {}).reduce(
    (sum, month) => sum + Object.keys(month || {}).length,
    0
  ) + Object.values(data.dailyData || {}).reduce(
    (sum, month) => sum + Object.values(month || {}).reduce(
      (monthSum, day) => monthSum + Object.keys(day || {}).length,
      0
    ),
    0
  )

const migrateSavedData = parsed => {
  const source = parsed && typeof parsed === 'object' ? parsed : {}
  const oldTargets = source.targets || {}
  const oldDailyData = source.dailyData || {}
  if (source.schemaVersion === 3) {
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
    targets: { ...(source.legacyData?.targets || {}) },
    dailyData: { ...(source.legacyData?.dailyData || {}) },
  }

  for (const [month, monthTargets] of Object.entries(oldTargets)) {
    targets[month] = {}
    if (source.schemaVersion === 2) {
      for (const process of durationProcesses) {
        const oldValue = monthTargets?.[process.id]
        if (typeof oldValue === 'string' && isValidDuration(oldValue)) {
          targets[month][process.id] = oldValue
        } else if (oldValue !== undefined) {
          legacyData.targets[month] = {
            ...legacyData.targets[month],
            [process.id]: oldValue,
          }
        }
      }
      for (const process of sessionProcesses) {
        const oldValue = monthTargets?.[process.id]
        if (oldValue !== undefined && COUNT_PATTERN.test(String(oldValue)) && Number.isSafeInteger(Number(oldValue))) {
          targets[month][process.id] = String(oldValue)
        } else if (oldValue !== undefined) {
          legacyData.targets[month] = {
            ...legacyData.targets[month],
            [process.id]: oldValue,
          }
        }
      }
      for (const [processId, oldValue] of Object.entries(monthTargets || {})) {
        if (![...durationProcesses, ...sessionProcesses].some(process => process.id === processId)) {
          legacyData.targets[month] = {
            ...legacyData.targets[month],
            [processId]: oldValue,
          }
        }
      }
    } else {
      for (const process of additionalProcesses) {
        const oldValue = monthTargets?.[process.label]
        if (typeof oldValue === 'string' && isValidDuration(oldValue)) {
          targets[month][process.id] = oldValue
        }
      }
    }
  }

  for (const [month, entries] of Object.entries(oldDailyData)) {
    dailyData[month] = {}
    for (const [date, day] of Object.entries(entries || {})) {
      dailyData[month][date] = {}
      if (source.schemaVersion === 2) {
        for (const process of durationProcesses) {
          const oldValue = day?.[process.id]
          if (typeof oldValue === 'string' && isValidDuration(oldValue)) {
            dailyData[month][date][process.id] = oldValue
          } else if (oldValue !== undefined) {
            legacyData.dailyData[month] = {
              ...legacyData.dailyData[month],
              [date]: {
                ...legacyData.dailyData[month]?.[date],
                [process.id]: oldValue,
              },
            }
          }
        }
        for (const process of sessionProcesses) {
          const oldValue = day?.[process.id]
          if (oldValue !== undefined && COUNT_PATTERN.test(String(oldValue)) && Number.isSafeInteger(Number(oldValue))) {
            dailyData[month][date][process.id] = String(oldValue)
          } else if (oldValue !== undefined) {
            legacyData.dailyData[month] = {
              ...legacyData.dailyData[month],
              [date]: {
                ...legacyData.dailyData[month]?.[date],
                [process.id]: oldValue,
              },
            }
          }
        }
        for (const [processId, oldValue] of Object.entries(day || {})) {
          if (![...durationProcesses, ...sessionProcesses].some(process => process.id === processId)) {
            legacyData.dailyData[month] = {
              ...legacyData.dailyData[month],
              [date]: {
                ...legacyData.dailyData[month]?.[date],
                [processId]: oldValue,
              },
            }
          }
        }
      } else {
        for (const process of additionalProcesses) {
          const oldValue = day?.[process.label]
          if (typeof oldValue === 'string' && isValidDuration(oldValue)) {
            dailyData[month][date][process.id] = oldValue
          }
        }
      }
    }
  }

  if (source.schemaVersion !== 2) {
    legacyData.targets = { ...legacyData.targets, ...oldTargets }
    legacyData.dailyData = { ...legacyData.dailyData, ...oldDailyData }
  }

  return { schemaVersion: 3, targets, dailyData, legacyData }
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
  const [localBackup] = useState(loadSavedData)
  const [savedData, setSavedData] = useState(localBackup)
  const [drafts, setDrafts] = useState({})
  const [dataStatus, setDataStatus] = useState(supabase ? 'loading' : 'unconfigured')
  const [dataError, setDataError] = useState('')
  const [saveMessage, setSaveMessage] = useState('')
  const [authUser, setAuthUser] = useState(null)
  const [dashboardRole, setDashboardRole] = useState(null)
  const [managedUsers, setManagedUsers] = useState(null)
  const [userManagementError, setUserManagementError] = useState('')
  const [userManagementMessage, setUserManagementMessage] = useState('')
  const [roleUpdateInProgress, setRoleUpdateInProgress] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [busy, setBusy] = useState(false)

  const refreshSharedData = useCallback(async () => {
    const data = await loadSharedData()
    setSavedData(data)
    setDataError('')
    return data
  }, [])

  useEffect(() => {
    if (!supabase) return undefined

    let active = true
    let realtimeVersion = 0
    const refresh = async () => {
      const versionAtStart = realtimeVersion
      try {
        const data = await loadSharedData()
        if (active) {
          if (versionAtStart !== realtimeVersion) {
            void refresh()
            return
          }
          setSavedData(data)
          setDataStatus('ready')
          setDataError('')
        }
      } catch (error) {
        if (active) {
          setDataStatus('error')
          setDataError(`Could not load shared dashboard data: ${error.message}`)
        }
      }
    }
    const applyRealtimeChange = (table, payload) => {
      realtimeVersion += 1
      const row = payload.eventType === 'DELETE' ? payload.old : payload.new
      setSavedData(previous => {
        const next = {
          ...previous,
          targets: { ...previous.targets },
          dailyData: { ...previous.dailyData },
        }

        if (table === 'monthly_targets') {
          const month = row.month_start.slice(0, 7)
          const targets = { ...(next.targets[month] || {}) }
          if (payload.eventType === 'DELETE') delete targets[row.process_id]
          else targets[row.process_id] = row.target_value
          if (Object.keys(targets).length) next.targets[month] = targets
          else delete next.targets[month]
        } else {
          const month = row.entry_date.slice(0, 7)
          const dates = { ...(next.dailyData[month] || {}) }
          const entries = { ...(dates[row.entry_date] || {}) }
          if (payload.eventType === 'DELETE') delete entries[row.process_id]
          else entries[row.process_id] = row.actual_value
          if (Object.keys(entries).length) dates[row.entry_date] = entries
          else delete dates[row.entry_date]
          if (Object.keys(dates).length) next.dailyData[month] = dates
          else delete next.dailyData[month]
        }

        return next
      })
    }

    void refresh()
    const channel = supabase
      .channel('shared-dashboard-updates')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'monthly_targets' }, payload =>
        applyRealtimeChange('monthly_targets', payload)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_entries' }, payload =>
        applyRealtimeChange('daily_entries', payload)
      )
      .subscribe()
    const refreshInterval = window.setInterval(refresh, 60_000)

    return () => {
      active = false
      window.clearInterval(refreshInterval)
      void supabase.removeChannel(channel)
    }
  }, [])

  useEffect(() => {
    if (!supabase) return undefined

    let active = true
    let authStateReceived = false
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) {
        authStateReceived = true
        setAuthUser(session?.user ?? null)
        setDashboardRole(null)
        setAuthError('')
      }
    })
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active || authStateReceived) return
      if (error) setAuthError(`Could not check sign-in status: ${error.message}`)
      setAuthUser(data.session?.user ?? null)
    }).catch(error => {
      if (active && !authStateReceived) setAuthError(`Could not check sign-in status: ${error.message}`)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!supabase || !authUser) {
      return undefined
    }

    let active = true
    const refreshRole = async () => {
      try {
        const role = await getDashboardRole(authUser.id)
        if (active) setDashboardRole(role)
      } catch (error) {
        if (active) setAuthError(`Could not check dashboard permissions: ${error.message}`)
      }
    }

    void refreshRole()
    const channel = supabase
      .channel(`dashboard-role-${authUser.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'dashboard_editors',
          filter: `user_id=eq.${authUser.id}`,
        },
        () => void refreshRole()
      )
      .subscribe()

    return () => {
      active = false
      void supabase.removeChannel(channel)
    }
  }, [authUser])

  const canEdit = dataStatus === 'ready' && ['admin', 'editor'].includes(dashboardRole)
  const canDelete = canEdit
  const canManageUsers = dataStatus === 'ready' && dashboardRole === 'admin'

  const refreshManagedUsers = useCallback(async () => {
    const users = await listDashboardUsers()
    setManagedUsers(users)
    setUserManagementError('')
    return users
  }, [])

  useEffect(() => {
    if (!canManageUsers) return undefined

    let active = true
    listDashboardUsers().then(users => {
      if (active) {
        setManagedUsers(users)
        setUserManagementError('')
      }
    }).catch(error => {
      if (active) {
        setManagedUsers([])
        setUserManagementError(`Could not load users: ${formatAccessError(error)}`)
      }
    })

    return () => {
      active = false
    }
  }, [authUser?.id, canManageUsers])

  const monthTargets = savedData.targets?.[selectedMonth] || {}
  const monthEntries = savedData.dailyData?.[selectedMonth] || {}

  const updateTarget = (processId, value) => {
    setSavedData(previous => ({
      ...previous,
      schemaVersion: 3,
      targets: {
        ...previous.targets,
        [selectedMonth]: {
          ...previous.targets?.[selectedMonth],
          [processId]: value,
        },
      },
    }))
    if (!canEdit) return

    setSaveMessage('')
    setDataError('')
    void saveTarget(selectedMonth, processId, value).then(() => {
      setSaveMessage('Changes saved to the shared dashboard.')
    }).catch(async error => {
      const saveError = `Could not save target: ${formatAccessError(error)}`
      try {
        await refreshSharedData()
        setDataError(saveError)
      } catch (refreshError) {
        setDataError(`${saveError} Shared data refresh also failed: ${refreshError.message}`)
      }
    })
  }

  const updateDaily = (date, processId, value) => {
    setSavedData(previous => ({
      ...previous,
      schemaVersion: 3,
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
    if (!canEdit) return

    setSaveMessage('')
    setDataError('')
    void saveDailyEntry(date, processId, value).then(() => {
      setSaveMessage('Changes saved to the shared dashboard.')
    }).catch(async error => {
      const saveError = `Could not save daily entry: ${formatAccessError(error)}`
      try {
        await refreshSharedData()
        setDataError(saveError)
      } catch (refreshError) {
        setDataError(`${saveError} Shared data refresh also failed: ${refreshError.message}`)
      }
    })
  }

  const durationTarget = durationProcesses.reduce(
    (sum, process) => sum + durationToSeconds(monthTargets[process.id]),
    0
  )
  const getSessionTarget = processId => Number(monthTargets[processId] || 0)
  const getProcessActual = processId =>
    Object.values(monthEntries).reduce(
      (sum, day) => sum + durationToSeconds(day?.[processId]),
      0
    )
  const getSessionActual = processId =>
    Object.values(monthEntries).reduce(
      (sum, day) => sum + Number(day?.[processId] || 0),
      0
    )
  const durationActual = durationProcesses.reduce(
    (sum, process) => sum + getProcessActual(process.id),
    0
  )
  const sessionActual = sessionProcesses.reduce(
    (sum, process) => sum + getSessionActual(process.id),
    0
  )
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
    const inputId = kind === 'target' ? `target-${process.id}` : `daily-${date}-${process.id}`
    if (!canEdit) {
      return <span id={inputId} className="read-only-value">{value || '—'}</span>
    }

    return (
      <>
        <input
          id={inputId}
          type="text"
          inputMode="text"
          placeholder="HH:MM:SS"
          disabled={!canEdit}
          aria-label={`${process.label} ${kind === 'target' ? 'monthly target' : 'daily actual'} duration`}
          aria-invalid={!valid}
          value={value}
          onChange={event => {
            const next = event.target.value
            setDrafts(previous => ({ ...previous, [key]: next }))
            if (next === '' && !canDelete) {
              setDataError('Access denied: only Editors and Admins can delete targets or daily entries.')
            } else if (isValidDuration(next)) {
              update(process.id, next)
            }
          }}
          onBlur={() => {
            if (!valid || (!canDelete && value === '')) clearDraft(key)
          }}
        />
        {!valid && <span className="input-error">Use HH:MM:SS (minutes and seconds 00–59).</span>}
      </>
    )
  }

  const renderSessionInput = (kind, date, process) => {
    const key = draftKey(kind, date, process.id)
    const storedValue =
      kind === 'target'
        ? monthTargets[process.id]
        : monthEntries[date]?.[process.id]
    const value = getInputValue(kind, date, process.id, storedValue)
    const valid = value === '' || (COUNT_PATTERN.test(String(value)) && Number.isSafeInteger(Number(value)))
    const update = kind === 'target' ? updateTarget : (id, next) => updateDaily(date, id, next)
    const inputId = kind === 'target' ? `target-${process.id}` : `daily-${date}-${process.id}`
    if (!canEdit) {
      return <span id={inputId} className="read-only-value">{value || '—'}</span>
    }

    return (
      <>
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          placeholder="0"
          disabled={!canEdit}
          aria-label={`${process.label} ${kind === 'target' ? 'monthly target' : 'daily actual'} session ID count`}
          aria-invalid={!valid}
          value={value}
          onChange={event => {
            const next = event.target.value
            setDrafts(previous => ({ ...previous, [key]: next }))
            if (next === '' && !canDelete) {
              setDataError('Access denied: only Editors and Admins can delete targets or daily entries.')
            } else if (COUNT_PATTERN.test(next) && Number.isSafeInteger(Number(next))) {
              update(process.id, next)
            }
          }}
          onBlur={() => {
            if (!valid || (!canDelete && value === '')) clearDraft(key)
          }}
        />
        {!valid && <span className="input-error">Enter a non-negative whole number of session IDs.</span>}
      </>
    )
  }

  const legacyValueCount = Object.values(localBackup.legacyData?.targets || {}).reduce(
    (sum, monthData) => sum + Object.keys(monthData || {}).length,
    0
  ) + Object.values(localBackup.legacyData?.dailyData || {}).reduce(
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
  const getDailySessions = date =>
    sessionProcesses.reduce(
      (sum, process) => sum + Number(monthEntries[date]?.[process.id] || 0),
      0
    )

  const performanceRow = process => {
    const isSession = sessionProcesses.some(item => item.id === process.id)
    const target = isSession
      ? getSessionTarget(process.id)
      : durationToSeconds(monthTargets[process.id])
    const actual = isSession ? getSessionActual(process.id) : getProcessActual(process.id)
    const percent = target ? (actual / target) * 100 : 0
    const format = isSession ? formatNumber : secondsToDuration
    const status = percent >= 100 ? 'achieved' : actual > 0 ? 'in-progress' : 'below-target'

    return (
      <div className={`performance-row status-${status}`} key={process.id}>
        <div className="performance-heading">
          <strong>{process.label}</strong>
          <span className="status-label">{status === 'in-progress' ? 'In progress' : status === 'below-target' ? 'Below target' : 'Achieved'}</span>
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
            className={`progress-fill ${status}`}
            style={{ width: `${Math.min(percent, 100)}%` }}
          />
        </div>
      </div>
    )
  }

  const handleSignIn = async event => {
    event.preventDefault()
    if (!supabase) return
    setBusy(true)
    setAuthError('')
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw error
      setPassword('')
      setAuthOpen(false)
    } catch (error) {
      setAuthError(`Sign-in failed: ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  const handleSignOut = async () => {
    if (!supabase) return
    setBusy(true)
    try {
      const { error } = await supabase.auth.signOut()
      if (error) throw error
    } catch (error) {
      setAuthError(`Sign-out failed: ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  const handleRoleChange = async (userId, role) => {
    if (!canManageUsers || !authUser) {
      setUserManagementError('Access denied: administrator access is required to manage users.')
      return
    }

    setRoleUpdateInProgress(true)
    setUserManagementError('')
    setUserManagementMessage('')
    try {
      await setDashboardUserRole(userId, role)
      setManagedUsers(previous =>
        (previous || []).map(user => user.user_id === userId ? { ...user, role } : user)
      )
      setUserManagementMessage(`User role updated to ${role.toUpperCase()}.`)

      if (userId === authUser.id) {
        setDashboardRole(role)
      } else {
        await refreshManagedUsers()
      }
    } catch (error) {
      setUserManagementError(`Could not update user role: ${formatAccessError(error)}`)
    } finally {
      setRoleUpdateInProgress(false)
    }
  }

  const handleBackupImport = async event => {
    const file = event.target.files?.[0]
    if (!file) return

    setBusy(true)
    setDataError('')
    try {
      const backup = migrateSavedData(JSON.parse(await file.text()))
      const imported = await importSavedData(backup)
      await refreshSharedData()
      setSaveMessage(
        `Processed ${formatNumber(imported.targets)} target and ${formatNumber(imported.entries)} daily backup values. Existing shared records were kept.`
      )
    } catch (error) {
      setDataError(`Could not import backup: ${formatAccessError(error)}`)
    } finally {
      setBusy(false)
      event.target.value = ''
    }
  }

  const handleLocalImport = async () => {
    setBusy(true)
    setDataError('')
    try {
      const imported = await importSavedData(localBackup)
      await refreshSharedData()
      setSaveMessage(
        `Processed ${formatNumber(imported.targets)} target and ${formatNumber(imported.entries)} daily backup values. Existing shared records were kept.`
      )
    } catch (error) {
      setDataError(`Could not import this browser's saved data: ${formatAccessError(error)}`)
    } finally {
      setBusy(false)
    }
  }

  const handleLocalExport = () => {
    const file = new Blob([JSON.stringify(localBackup, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = 'monthly-operations-dashboard-backup.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  const localValueCount = countSavedValues(localBackup)
  const hasLocalBackup = localValueCount + legacyValueCount > 0

  return (
    <div className="app-shell">
      <header className="top-header">
        <div className="header-content">
          <div className="header-brand">
            <img className="company-logo" src={companyLogo} alt="Company logo" />
          </div>
          <div className="header-title">
            <h1>Physical AL Operational Dashboard</h1>
            <p>Production overview • Targets • Daily performance</p>
          </div>
          <div className="header-tools">
            <div className="month-picker">
              <label htmlFor="report-month">Reporting Month</label>
              <input
                id="report-month"
                type="month"
                value={selectedMonth}
                onChange={event => setSelectedMonth(event.target.value)}
              />
            </div>
            <div className="access-control">
              {authUser ? (
                <>
                  <span>{canEdit ? `${dashboardRole} access` : 'Viewer access'}</span>
                  <button type="button" onClick={handleSignOut} disabled={busy}>Sign out</button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAuthOpen(open => !open)
                    setAuthError('')
                  }}
                  disabled={!supabase}
                >
                  Sign in
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="dashboard-content">
        <div className="welcome-row">
          <div>
            <h2>{monthLabel} Overview</h2>
            <p>Monitor monthly targets and production progress across processes.</p>
          </div>
          <span className={`saved-indicator ${dataStatus === 'ready' ? '' : 'saved-indicator-pending'}`}>
            <span className="saved-dot" />
            {dataStatus === 'ready' ? 'Shared cloud data' : dataStatus === 'loading' ? 'Connecting to shared data' : 'Cloud setup required'}
          </span>
        </div>

        {authOpen && (
          <form className="editor-login" onSubmit={handleSignIn}>
            <label>
              Account email
              <input
                type="email"
                autoComplete="username"
                value={email}
                onChange={event => setEmail(event.target.value)}
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                required
              />
            </label>
            <button type="submit" disabled={busy}>Sign in</button>
          </form>
        )}

        {dataStatus === 'unconfigured' && (
          <p className="data-notice" role="status">
            {supabaseConfigError || 'Shared storage is not configured.'} Apply
            <code> supabase/schema.sql</code> if the database is not initialized. This browser's saved data is read-only until then.
          </p>
        )}
        {dataStatus === 'loading' && <p className="data-notice" role="status">Loading shared dashboard data…</p>}
        {dataError && <p className="data-error" role="alert">{dataError}</p>}
        {authError && <p className="data-error" role="alert">{authError}</p>}
        {saveMessage && <p className="data-success" role="status">{saveMessage}</p>}

        {canManageUsers && (
          <section className="panel user-management" aria-labelledby="user-management-heading">
            <div className="panel-heading">
              <div>
                <h2 id="user-management-heading">User Management</h2>
                <p>Assign dashboard access. New users start as Viewers.</p>
              </div>
              <button
                type="button"
                onClick={() => refreshManagedUsers().catch(error =>
                  setUserManagementError(`Could not load users: ${formatAccessError(error)}`)
                )}
                disabled={roleUpdateInProgress}
              >
                Refresh users
              </button>
            </div>
            {userManagementError && <p className="data-error" role="alert">{userManagementError}</p>}
            {userManagementMessage && <p className="data-success" role="status">{userManagementMessage}</p>}
            {managedUsers === null ? (
              <p className="data-notice" role="status">Loading registered users…</p>
            ) : (
              <div className="user-table-wrap">
                <table className="user-management-table">
                  <thead>
                    <tr>
                      <th scope="col">User</th>
                      <th scope="col">Registered</th>
                      <th scope="col">Role</th>
                      <th scope="col">Manage access</th>
                    </tr>
                  </thead>
                  <tbody>
                    {managedUsers.map(user => (
                      <tr key={user.user_id}>
                        <td>{user.email || user.user_id}</td>
                        <td>{user.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}</td>
                        <td><span className={`role-badge role-${user.role}`}>{user.role.toUpperCase()}</span></td>
                        <td className="user-role-actions">
                          <label>
                            <span className="visually-hidden">Role for {user.email || user.user_id}</span>
                            <select
                              value={user.role}
                              onChange={event => handleRoleChange(user.user_id, event.target.value)}
                              disabled={roleUpdateInProgress}
                            >
                              <option value="viewer">Viewer</option>
                              <option value="editor">Editor</option>
                              <option value="admin">Admin</option>
                            </select>
                          </label>
                          {user.role !== 'viewer' && (
                            <button
                              type="button"
                              onClick={() => handleRoleChange(user.user_id, 'viewer')}
                              disabled={roleUpdateInProgress}
                            >
                              Revoke elevated access
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!managedUsers.length && (
                      <tr><td colSpan="4">No registered users found.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {hasLocalBackup && (
          <div className="backup-tools">
            <span>
              {localValueCount > 0
                ? `${formatNumber(localValueCount)} saved value(s) found in this browser.`
                : 'Legacy browser data is available for backup.'}
            </span>
            <button type="button" onClick={handleLocalExport}>Download browser backup</button>
            {canEdit && (
              <>
                <button type="button" onClick={handleLocalImport} disabled={busy}>
                  Merge browser backup to shared data
                </button>
                <span className="file-import">
                  Import a browser backup file
                  <input type="file" accept="application/json,.json" onChange={handleBackupImport} disabled={busy} />
                </span>
              </>
            )}
          </div>
        )}
        {canEdit && !hasLocalBackup && (
          <div className="backup-tools">
            <label className="file-import">
              Import a browser backup file
              <input type="file" accept="application/json,.json" onChange={handleBackupImport} disabled={busy} />
            </label>
          </div>
        )}

        {legacyValueCount > 0 && (
          <p className="legacy-notice">
            {formatNumber(legacyValueCount)} previous-format value(s) are retained in browser storage. Only values already in HH:MM:SS format were migrated into duration totals.
          </p>
        )}

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Monthly Process Targets</h2>
              <p>Set duration and session targets separately for {monthLabel}.</p>
            </div>
            <span className="section-tag">13 targets</span>
          </div>

          <div className="target-section">
            <div className="subsection-heading">
              <div><h3>Trace AI</h3><p>Dedicated duration and session ID count targets</p></div>
              <span className="target-total">Duration total: {secondsToDuration(traceAiDurationProcesses.reduce((sum, process) => sum + durationToSeconds(monthTargets[process.id]), 0))}</span>
            </div>
            <div className="target-grid trace-ai-grid">
              {traceAiProcesses.map(process => {
                const isSession = sessionProcesses.some(item => item.id === process.id)
                return (
                  <div className="target-item" key={process.id}>
                    <label htmlFor={`target-${process.id}`}>
                      {process.label} Target {isSession ? '(Session ID count)' : 'Duration (HH:MM:SS)'}
                    </label>
                    <div className="unit-input">
                      {isSession ? renderSessionInput('target', null, process) : renderDurationInput('target', null, process)}
                      <span className="unit-label">{isSession ? 'Session IDs' : 'Duration · HH:MM:SS'}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="target-section">
            <div className="subsection-heading">
              <div><h3>Additional Operations</h3><p>All targets use HH:MM:SS duration</p></div>
              <span className="target-total">Duration total: {secondsToDuration(additionalProcesses.reduce((sum, process) => sum + durationToSeconds(monthTargets[process.id]), 0))}</span>
            </div>
            <div className="target-grid">
              {additionalProcesses.map(process => (
                <div className="target-item" key={process.id}>
                  <label htmlFor={`target-${process.id}`}>{process.label} Target Duration (HH:MM:SS)</label>
                  <div className="unit-input">
                    {renderDurationInput('target', null, process)}
                    <span className="unit-label">Duration · HH:MM:SS</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="monthly-total-line">
            <span>Total monthly duration target</span>
            <strong>{secondsToDuration(durationTarget)}</strong>
            <span className="sessions-total">
              Session ID targets: {sessionProcesses.map(process =>
                `${process.label.replace('Trace AI – ', '')} ${formatNumber(getSessionTarget(process.id))}`
              ).join(' · ')}
            </span>
          </div>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Daily Production Entry</h2>
              <p>Enter durations as HH:MM:SS and Trace AI session ID counts as non-negative whole numbers.</p>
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
                  <th colSpan={traceAiProcesses.length}>Trace AI</th>
                  <th colSpan={additionalProcesses.length}>Additional Operations — Duration</th>
                  <th className="sticky-duration-total" rowSpan="2">Daily Duration Total</th>
                  <th className="sticky-session-total" rowSpan="2">Daily Session ID Total</th>
                </tr>
                <tr>
                  {traceAiProcesses.map(process => (
                    <th key={process.id}>{process.label.replace('Trace AI – ', '')}{sessionProcesses.some(item => item.id === process.id) ? ' (IDs)' : ' (Duration)'}</th>
                  ))}
                  {additionalProcesses.map(process => <th key={process.id}>{process.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {days.map(day => {
                  const date = `${selectedMonth}-${String(day).padStart(2, '0')}`
                  return (
                    <tr key={date}>
                      <td className="sticky-date date-cell">{String(day).padStart(2, '0')}</td>
                      {traceAiProcesses.map(process => (
                        <td key={process.id}>
                          {sessionProcesses.some(item => item.id === process.id)
                            ? renderSessionInput('daily', date, process)
                            : renderDurationInput('daily', date, process)}
                        </td>
                      ))}
                      {additionalProcesses.map(process => (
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
                  {traceAiProcesses.map(process => (
                    <td key={process.id} className="total-cell">
                      {sessionProcesses.some(item => item.id === process.id)
                        ? formatNumber(getSessionActual(process.id))
                        : secondsToDuration(getProcessActual(process.id))}
                    </td>
                  ))}
                  {additionalProcesses.map(process => (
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
              <h3>Additional Operations</h3>
              {additionalProcesses.map(performanceRow)}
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

export default App
