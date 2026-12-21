import { AppProvider, useApp } from './app/store';
import { AuthGate } from './auth/AuthGate';
import { Overlays } from './components/Overlays';
import { MobileNav, Sidebar, Topbar } from './components/Shell';
import { Sprite } from './components/Sprite';
import { AgentPage } from './pages/AgentPage';
import { CalendarPage } from './pages/CalendarPage';
import { FilesPage } from './pages/FilesPage';
import { NavPage } from './pages/NavPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SubscriptionsPage } from './pages/SubscriptionsPage';
import { TasksPage } from './pages/TasksPage';
import { TodayPage } from './pages/TodayPage';

function AppLayout() {
  const { page, frameSrc } = useApp();
  return (
    <>
      <Sprite />
      <div className="app">
        <div className="shell">
          <Sidebar />
          <main className="main">
            <Topbar />
            <div className="content">
              <TodayPage />
              <TasksPage />
              <SubscriptionsPage />
              <FilesPage />
              <SettingsPage />
              <NotificationsPage />
              <AgentPage />
              <CalendarPage />
              <NavPage />
              <section className={`view${page === 'nav' ? ' active' : ''}`} id="view-navframe">
                <div className="frame-wrap">
                  <iframe
                    id="navframe"
                    className="svc-frame"
                    title="SunPanel 导航页"
                    src={frameSrc.nav ?? undefined}
                  ></iframe>
                </div>
              </section>
              <section className={`view${page === 'files' ? ' active' : ''}`} id="view-filesframe">
                <div className="frame-wrap">
                  <iframe
                    id="filesframe"
                    className="svc-frame"
                    title="OpenList 文件柜"
                    src={frameSrc.files ?? undefined}
                  ></iframe>
                </div>
              </section>
            </div>
          </main>
        </div>
        <MobileNav />
      </div>
      <Overlays />
    </>
  );
}

export function App() {
  return (
    <AuthGate>
      <AppProvider>
        <AppLayout />
      </AppProvider>
    </AuthGate>
  );
}
