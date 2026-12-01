// Linjeikoner til sidemenyen — samme konvensjon som resten av appen (viewBox 24,
// strokeWidth 1.5, round caps/joins). Noen (hjem, bok, saks, tannhjul, chevron, bars,
// x, bilde) er standard heroicons-outline-former; broderi/lager-ikonene under er egne,
// enkle tilnærminger siden det ikke finnes noen fasit for "tråd" eller "knapp" der.

export type IconName =
  | 'home' | 'book' | 'folder' | 'thread' | 'leaf' | 'hoop' | 'photo'
  | 'scissors' | 'box' | 'fabric' | 'button' | 'sewingfoot' | 'gear'
  | 'menu' | 'close' | 'chevronDown' | 'chevronRight' | 'yarn' | 'check' | 'plusminus'
  | 'play' | 'refresh'

const PATHS: Record<IconName, string> = {
  // Nøste med to pinner, egen enkel form som tråd/knapp-ikonene.
  yarn: 'M12 20.25a7.5 7.5 0 100-15 7.5 7.5 0 000 15zM6 9.5c3 .5 6.5 3 8 8.5M9 5.75c3 1.5 6 5.5 6.5 11M5 13c2.5-.25 5 1 6.75 3.5M15.75 3.75L21 2.25M17.25 6L22 5.25',
  home: 'M2.25 12l8.954-8.955a1.5 1.5 0 012.122 0L21.75 12M4.5 9.75V19.5a1.5 1.5 0 001.5 1.5h3.75v-6h4.5v6H18a1.5 1.5 0 001.5-1.5V9.75',
  book: 'M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25',
  folder: 'M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 00-1.883 2.542l.857 6a2.25 2.25 0 002.227 1.932H19.05a2.25 2.25 0 002.227-1.932l.857-6a2.25 2.25 0 00-1.883-2.542m-16.5 0V6A2.25 2.25 0 015.25 3.75h3.879a1.5 1.5 0 011.06.44l2.122 2.12a1.5 1.5 0 001.06.44H18.75A2.25 2.25 0 0121 8.75v1.026',
  scissors: 'M7.848 8.25l1.536.887M7.848 8.25a3 3 0 11-1.997-1.15l1.997 1.15zm0 0L12 12m1.536-.887a3 3 0 105.109-3.19 3 3 0 00-5.109 3.19zm0 0L12 12m0 0l-4.152 2.363m5.688-1.476a3 3 0 105.109 3.19 3 3 0 00-5.109-3.19zm-1.536.887l1.536-.887M12 12l-1.536.887',
  gear: 'M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.216.456a1.125 1.125 0 01-1.37-.49l-1.296-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.369-.491l1.217.456c.355.133.75.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.213-1.28z M15 12a3 3 0 11-6 0 3 3 0 016 0z',
  // Hake i sirkel (heroicons check-circle) — Gjennomgang.
  check: 'M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  // Pluss over minus — øke/felle-kalkulatoren.
  plusminus: 'M12 4.5v9M7.5 9h9M7.5 18h9',
  menu: 'M3.75 6.75h16.5M3.75 12h16.5M3.75 17.25h16.5',
  close: 'M6 18L18 6M6 6l12 12',
  chevronDown: 'M19 9l-7 7-7-7',
  chevronRight: 'M9 5l7 7-7 7',
  // «Fortsett» in the bottom bar.
  play: 'M7.5 5.25v13.5L18.75 12z',
  // «Oppdater oversikten i Drive».
  refresh: 'M16.5 9.75h4.5v-4.5M7.5 14.25H3v4.5M20.25 9.75A8.25 8.25 0 005.4 6.4M3.75 14.25a8.25 8.25 0 0014.85 3.35',
  photo: 'M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909M3 3h18a1.5 1.5 0 011.5 1.5v15a1.5 1.5 0 01-1.5 1.5H3a1.5 1.5 0 01-1.5-1.5v-15A1.5 1.5 0 013 3zm12 6.75a1.125 1.125 0 100-2.25 1.125 1.125 0 000 2.25z',
  // Trådnøste med nål — Broderi (parent).
  thread: 'M12 3a5 5 0 100 10 5 5 0 000-10zm0 10v8m0 0l-2-2m2 2l2-2M9.5 6.5a3 3 0 015 0',
  // Spire/blad — Mine motiver.
  leaf: 'M5 20c9 0 14-5 14-14V4h-2C8 4 5 9 5 18v2zm0-2c0-4 2-8 6-10',
  // Broderiring — Broderikomposisjon.
  hoop: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 21v1.5M8 3.5L7 2M16 3.5l1-1.5',
  // Stoffrull — Stoff.
  fabric: 'M3.75 6a2.25 2.25 0 012.25-2.25h6A2.25 2.25 0 0114.25 6v12a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18V6zM14.25 8.25h3A2.25 2.25 0 0119.5 10.5v6a2.25 2.25 0 01-2.25 2.25h-3',
  // Knapp — Tilbehør.
  button: 'M12 21a9 9 0 100-18 9 9 0 000 18zM10 10.5a.5.5 0 111 0 .5.5 0 01-1 0zm3 0a.5.5 0 111 0 .5.5 0 01-1 0zm-3 3a.5.5 0 111 0 .5.5 0 01-1 0zm3 0a.5.5 0 111 0 .5.5 0 01-1 0z',
  // Symaskinfot — Utstyr.
  sewingfoot: 'M6 3v6.75c0 1.243 1.007 2.25 2.25 2.25h.75v9M12 9.75h6a2.25 2.25 0 012.25 2.25v.75a2.25 2.25 0 01-2.25 2.25h-6M9 9.75h3',
  // Eske — Lager (parent).
  box: 'M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25M21 7.5v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9',
}

export function NavIcon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d={PATHS[name]} />
    </svg>
  )
}
