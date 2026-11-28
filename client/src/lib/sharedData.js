import { supabase } from './supabase'

const PAGE_SIZE = 1000
const sessionProcessIds = new Set(['traceAiTriage', 'traceAiGripperTriage'])
const durationProcessIds = new Set([
  'traceAiTrimming',
  'traceAiAnnotation',
  'traceVla',
  'traceCapture',
  'atlasHousehold',
  'atlasCommercial',
  'globalLogic',
  'claro',
  'arcticVla',
  'narrationDc',
  'arcticSop',
])
const durationPattern = /^\d{2,}:[0-5]\d:[0-5]\d$/
const countPattern = /^\d+$/
const isValidMonth = month => /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
const isValidDate = date =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(`${date}T00:00:00Z`)) &&
  new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date
const writeQueue = new Map()

const queueWrite = (key, write) => {
  const previous = writeQueue.get(key) || Promise.resolve()
  const current = previous.catch(() => {}).then(write)
  writeQueue.set(key, current)
  return current.finally(() => {
    if (writeQueue.get(key) === current) writeQueue.delete(key)
  })
}

const isValidProcessValue = (processId, value) => {
  if (sessionProcessIds.has(processId)) {
    return countPattern.test(String(value)) && Number.isSafeInteger(Number(value))
  }
  if (!durationProcessIds.has(processId) || !durationPattern.test(String(value))) return false
  const [hours, minutes, seconds] = String(value).split(':').map(Number)
  return Number.isSafeInteger(hours * 3600 + minutes * 60 + seconds)
}

const assertSupabase = () => {
  if (!supabase) {
    throw new Error('Supabase is not configured. Add the required Vite environment variables.')
  }
}

const readAllRows = async table => {
  const rows = []
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const dateColumn = table === 'monthly_targets' ? 'month_start' : 'entry_date'
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .order(dateColumn)
      .order('process_id')
      .range(offset, offset + PAGE_SIZE - 1)

    if (error) throw error
    rows.push(...data)
    if (data.length < PAGE_SIZE) return rows
  }
}

export const loadSharedData = async () => {
  assertSupabase()
  const [targets, entries] = await Promise.all([
    readAllRows('monthly_targets'),
    readAllRows('daily_entries'),
  ])
  const sharedData = {
    schemaVersion: 3,
    targets: {},
    dailyData: {},
    legacyData: { targets: {}, dailyData: {} },
  }

  for (const row of targets) {
    const month = row.month_start.slice(0, 7)
    sharedData.targets[month] ??= {}
    sharedData.targets[month][row.process_id] = row.target_value
  }

  for (const row of entries) {
    const month = row.entry_date.slice(0, 7)
    sharedData.dailyData[month] ??= {}
    sharedData.dailyData[month][row.entry_date] ??= {}
    sharedData.dailyData[month][row.entry_date][row.process_id] = row.actual_value
  }

  return sharedData
}

export const getDashboardRole = async userId => {
  assertSupabase()
  const { data, error } = await supabase
    .from('dashboard_editors')
    .select('role')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw error
  return data?.role ?? null
}

export const listDashboardUsers = async () => {
  assertSupabase()
  const { data, error } = await supabase.rpc('admin_list_dashboard_users')
  if (error) throw error
  return data
}

export const setDashboardUserRole = async (userId, role) => {
  assertSupabase()
  const { error } = await supabase.rpc('set_dashboard_user_role', {
    target_user_id: userId,
    target_role: role,
  })
  if (error) throw error
}

export const saveTarget = (month, processId, value) => queueWrite(
  `target:${month}:${processId}`,
  async () => {
    assertSupabase()
    const monthStart = `${month}-01`
    const query = supabase.from('monthly_targets')
    const result = value === ''
      ? await query.delete().eq('month_start', monthStart).eq('process_id', processId)
      : await query.upsert({
        month_start: monthStart,
        process_id: processId,
        target_type: sessionProcessIds.has(processId) ? 'session_count' : 'duration',
        target_value: String(value),
      }, { onConflict: 'month_start,process_id' })

    if (result.error) throw result.error
  }
)

export const saveDailyEntry = (date, processId, value) => queueWrite(
  `entry:${date}:${processId}`,
  async () => {
    assertSupabase()
    const query = supabase.from('daily_entries')
    const result = value === ''
      ? await query.delete().eq('entry_date', date).eq('process_id', processId)
      : await query.upsert({
        entry_date: date,
        process_id: processId,
        value_type: sessionProcessIds.has(processId) ? 'session_count' : 'duration',
        actual_value: String(value),
      }, { onConflict: 'entry_date,process_id' })

    if (result.error) throw result.error
  }
)

export const importSavedData = async savedData => {
  assertSupabase()
  const targetRows = Object.entries(savedData.targets || {})
    .filter(([month]) => isValidMonth(month))
    .flatMap(([month, targets]) =>
    Object.entries(targets || {})
      .filter(([processId, targetValue]) => isValidProcessValue(processId, targetValue))
      .map(([processId, targetValue]) => ({
        month_start: `${month}-01`,
        process_id: processId,
        target_type: sessionProcessIds.has(processId) ? 'session_count' : 'duration',
        target_value: String(targetValue),
      }))
  )
  const entryRows = Object.entries(savedData.dailyData || {}).flatMap(([month, dates]) =>
    Object.entries(dates || {})
      .filter(([date]) => isValidDate(date) && date.startsWith(`${month}-`))
      .flatMap(([date, entries]) =>
      Object.entries(entries || {})
        .filter(([processId, actualValue]) => isValidProcessValue(processId, actualValue))
        .map(([processId, actualValue]) => ({
          entry_date: date,
          process_id: processId,
          value_type: sessionProcessIds.has(processId) ? 'session_count' : 'duration',
          actual_value: String(actualValue),
        }))
    )
  )

  for (const [table, rows, conflict] of [
    ['monthly_targets', targetRows, 'month_start,process_id'],
    ['daily_entries', entryRows, 'entry_date,process_id'],
  ]) {
    for (let offset = 0; offset < rows.length; offset += 250) {
      const { error } = await supabase
        .from(table)
        .upsert(rows.slice(offset, offset + 250), { onConflict: conflict, ignoreDuplicates: true })
      if (error) throw error
    }
  }

  return { targets: targetRows.length, entries: entryRows.length }
}
