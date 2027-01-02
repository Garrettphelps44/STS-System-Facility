import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

// What an emailed link brought in. Read before createClient, which takes
// the hash and clears it.
const arrival = new URLSearchParams(window.location.hash.slice(1))
export const arrivedFromResetLink = arrival.get('type') === 'recovery'
export const badEmailLink = arrival.has('error_code') || arrival.has('error_description')

export const supabase = createClient(supabaseUrl, supabaseAnonKey)

// When the server itself fails (an email that won't send, a timeout) the
// sign-in library's message is just "{}". Say something a person can read.
export const authErrorText = (error, whenServerFails = 'Something went wrong on our end. Try again in a few minutes.') =>
  !error.message || error.message === '{}' ? whenServerFails : error.message
