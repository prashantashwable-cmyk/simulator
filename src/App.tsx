import { Component, lazy, Suspense, type ReactNode } from 'react';
import { HashRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { Header, BottomNav } from './components/Chrome';
import { Toaster } from './components/Toast';
import { Splash, Welcome } from './screens/Entry';
import Studio from './screens/Studio';
import { Dashboard, More } from './screens/Home';
import { Characters, Motions, PhysicsScreen, ClothingScreen, CameraScreen, TimelineScreen } from './screens/Workspace';
import { Presets, Projects } from './screens/Library';
import { ExportScreen, SettingsScreen } from './screens/ExportSettings';

const Cinema = lazy(() => import('./screens/Cinema'));

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(error);
  }
  render() {
    if (this.state.error)
      return (
        <div className="grid h-full place-items-center p-6 text-center" role="alert">
          <div className="glass max-w-sm p-5">
            <h1 className="font-display text-xl font-bold">Something went wrong</h1>
            <p className="mt-2 text-sm text-mist">{this.state.error.message}</p>
            <button className="btn-neon mt-4 rounded-xl px-4 py-2 text-sm font-semibold" onClick={() => location.reload()}>
              Reload app
            </button>
          </div>
        </div>
      );
    return this.props.children;
  }
}

function Shell() {
  return (
    <div className="flex h-full flex-col">
      <Header />
      <main className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        <Suspense fallback={<div className="p-6 text-mist">Loading…</div>}>
          <Outlet />
        </Suspense>
      </main>
      <BottomNav />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <HashRouter>
        <Routes>
          <Route path="/" element={<Splash />} />
          <Route path="/welcome" element={<Welcome />} />
          <Route element={<Shell />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/characters" element={<Characters />} />
            <Route path="/studio" element={<Studio />} />
            <Route path="/motions" element={<Motions />} />
            <Route path="/physics" element={<PhysicsScreen />} />
            <Route path="/clothing" element={<ClothingScreen />} />
            <Route path="/camera" element={<CameraScreen />} />
            <Route path="/timeline" element={<TimelineScreen />} />
            <Route path="/presets" element={<Presets />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/export" element={<ExportScreen />} />
            <Route path="/settings" element={<SettingsScreen />} />
            <Route path="/cinema" element={<Cinema />} />
            <Route path="/more" element={<More />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </HashRouter>
      <Toaster />
    </ErrorBoundary>
  );
}
