import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

// What an emailed link brought in. Read before createClient, which takes
// the hash and clears it.
const arrival = new URLSearchParams(window.location.hash.slice(1))
export const arrivedFromResetLink = arrival.get('type') === 'recovery'
export const badEmailLink = arrival.has('error_code') || arrival.has('error_description')

export const supabase = createClient(supabaseUrl, supabaseAnonKey)
