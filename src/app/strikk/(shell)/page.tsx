import { redirect } from 'next/navigation'
import { STRIKK_NAV } from '../sections'

export default function StrikkIndex() {
  redirect(STRIKK_NAV[0].href)
}
