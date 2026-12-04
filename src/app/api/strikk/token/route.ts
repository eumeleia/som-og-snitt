import { NextResponse } from 'next/server'
import { getStrikkOAuth2Client } from '@/lib/strikk-drive'
import { driveErrorResponse } from '../driveError'

// Kortlevd access-token til nettleseren, slik at PDF-en hentes rett fra Drive
// (files/{id}?alt=media) og aldri går gjennom en Vercel-funksjon med 4,5 MB-tak.
export async function GET() {
  try {
    const auth = await getStrikkOAuth2Client()
    const { token } = await auth.getAccessToken()
    if (!token) throw new Error('Kunne ikke hente access token')
    // expiresAt lets the browser keep the token until shortly before it runs out (drive.ts).
    return NextResponse.json({ accessToken: token, expiresAt: auth.credentials.expiry_date ?? null }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return driveErrorResponse(err, 'strikk/token')
  }
}
