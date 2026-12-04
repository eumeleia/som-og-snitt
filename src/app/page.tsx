'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { signedIn } from '@/lib/signed-in'

export default function Home() {
  const router = useRouter()

  useEffect(() => {
    void signedIn().then(ok => router.replace(ok ? '/dashboard' : '/login'))
  }, [router])

  return null
}
