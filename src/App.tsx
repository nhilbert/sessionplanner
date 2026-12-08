import { type ReactNode, useState } from 'react'
import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router'
import AppShell, { type NavExtensions } from './components/AppShell'
import WorkshopsPage from './pages/WorkshopsPage'
import PlannerPage from './pages/PlannerPage'
import PrintPage from './pages/PrintPage'
import SettingsPage from './pages/SettingsPage'
import LibraryPage from './pages/LibraryPage'
import LibraryEntryPage from './pages/LibraryEntryPage'
import LibraryReadingPrintPage from './pages/LibraryReadingPrintPage'
import DecksPage from './pages/DecksPage'
import PresentPage from './pages/PresentPage'
import PresenterPage from './pages/PresenterPage'
import ThemesPage from './pages/ThemesPage'
import TemplatesPage from './pages/TemplatesPage'
import PicturesPage from './pages/PicturesPage'
import { useSettings } from './store/useSettings'

/** What a build can add to the app without changing it. */
export interface Extensions {
  /** The name the app shows, for a build with a name of its own. */
  product?: string
  /** Where the app lies under its host, without a slash at the end: the pages, and the API below it. */
  basePath?: string
  /** More pages inside the app's frame. */
  routes?: RouteObject[]
  /** Its parts of the navigation: where the person is, pages of its own, who is signed in (components/AppShell.tsx). */
  navigation?: NavExtensions
  /** Leaves out a workshop's sharing by e-mail, for a build with its own way of inviting people. */
  workshopSharing?: false
  /** One place in a workshop's header for something of its own. */
  workshopTool?: (workshopId: string) => ReactNode
  /** One place at the end of the owner's settings for something of its own. */
  settingsSection?: () => ReactNode
  /** Decides whether the parts for the real owner alone show (the export of all data and media, a theme's own CSS); it gets the part and answers what to show. */
  ownerOnly?: (section: ReactNode) => ReactNode
  /** Its sign-out deletes the offline copy first (src/offline/client.ts, clearOfflineCopy); the settings then say so. */
  offlineSignOut?: true
}

/** The owner's pages (slides area, pictures): a guest who types their address lands on the workshops shared with them. */
function OwnerOnly({ children }: { children: ReactNode }) {
  const owner = useSettings((s) => s.me.owner)
  return owner ? children : <Navigate to="/" replace />
}

/** The library: the owner's, read by the guests it is switched on for (`me.library`). */
function LibraryReaders({ children }: { children: ReactNode }) {
  const me = useSettings((s) => s.me)
  return me.owner || me.library ? children : <Navigate to="/" replace />
}

const routes = ({ routes: extra = [], navigation }: Extensions): RouteObject[] => [
  {
    path: '/',
    element: <AppShell navigation={navigation} />,
    children: [
      ...extra,
      { index: true, element: <WorkshopsPage /> },
      { path: 'w/:id', element: <PlannerPage /> },
      { path: 'library', element: <LibraryReaders><LibraryPage /></LibraryReaders> },
      // One entry of the library on a page of its own. (`library/decks` below is an old address, not an entry.)
      { path: 'library/:id', element: <LibraryReaders><LibraryEntryPage /></LibraryReaders> },
      // The slides area: what slides are made from – the pool, the templates, the themes (docs/slides.md, section 7).
      { path: 'slides', element: <Navigate to="/slides/pool" replace /> },
      { path: 'slides/pool', element: <OwnerOnly><DecksPage /></OwnerOnly> },
      { path: 'slides/templates', element: <OwnerOnly><TemplatesPage /></OwnerOnly> },
      { path: 'slides/themes', element: <OwnerOnly><ThemesPage /></OwnerOnly> },
      // The picture pool of the themes, as an entry of its own in the navigation.
      { path: 'pictures', element: <OwnerOnly><PicturesPage /></OwnerOnly> },
      { path: 'decks', element: <Navigate to="/slides/pool" replace /> },
      { path: 'library/decks', element: <Navigate to="/slides/pool" replace /> },
      { path: 'templates', element: <Navigate to="/slides/templates" replace /> },
      { path: 'themes', element: <Navigate to="/slides/themes" replace /> },
      { path: 'settings', element: <SettingsPage /> },
    ],
  },
  { path: '/w/:id/print/:variant', element: <PrintPage /> },
  // One reading text of a library entry on paper; who may not read the library is told by the server that there is none.
  { path: '/library/:id/print/reading', element: <LibraryReadingPrintPage /> },
  { path: '/w/:id/present', element: <PresentPage /> },
  { path: '/w/:id/presenter', element: <PresenterPage /> },
  { path: '*', element: <Navigate to="/" replace /> },
]

export default function App({ extensions }: { extensions: Extensions }) {
  const [router] = useState(() => createBrowserRouter(routes(extensions), { basename: extensions.basePath || undefined }))
  return <RouterProvider router={router} />
}
