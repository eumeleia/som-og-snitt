import DashboardLayout from '@/app/dashboard/layout'

// The (shell) group gives the Strikk list pages the app's header, side menu, tabs and
// bottom bar. The PDF view in (viewer) and /strikk/prosjekt/[id] stay outside it and run
// full screen.
export default function StrikkShellLayout({ children }: { children: React.ReactNode }) {
  return (
    <DashboardLayout>
      {children}
    </DashboardLayout>
  )
}
