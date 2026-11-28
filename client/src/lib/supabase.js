import { createClient } from '@supabase/supabase-js'

const configuredSupabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

const getSupabaseUrl = value => {
  if (!value) return ''

  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('VITE_SUPABASE_URL must be the base Supabase project URL.')
  }

  const isLocalHttp = ['localhost', '127.0.0.1'].includes(url.hostname)
  if (
    (!isLocalHttp && url.protocol !== 'https:') ||
    (isLocalHttp && !['http:', 'https:'].includes(url.protocol)) ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      'VITE_SUPABASE_URL must contain only the base project URL, without API paths, query parameters, or fragments.'
    )
  }

  return url.origin
}

let supabase = null
let supabaseConfigError = ''

if (!configuredSupabaseUrl || !supabaseAnonKey?.trim()) {
  supabaseConfigError = 'Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to client/.env.local.'
} else {
  try {
    supabase = createClient(getSupabaseUrl(configuredSupabaseUrl), supabaseAnonKey.trim())
  } catch (error) {
    supabaseConfigError = error.message
  }
}

export { supabase, supabaseConfigError }
