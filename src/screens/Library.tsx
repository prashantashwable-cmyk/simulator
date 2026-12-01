import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Save, Trash2, Upload, Download, FolderOpen, Pencil, Cloud, CloudOff, Layers } from 'lucide-react';
import { PresetList } from '../components/Panels';
import { GlassPanel } from '../components/ui';
import { Viewport } from '../components/Viewport';
import { useSim } from '../state/store';
import { QUICK_PRESETS } from '../state/presets';
import { PHYSICS_SLIDERS } from '../engine/types';
import { deleteProject, listProjects, newId, saveProject, snapshotState, type SavedProject } from '../lib/projects';
import { getEngine, downloadBlob } from '../lib/engineHost';
import { cloudConfigured, pushProject, pullProjects } from '../lib/supabase';
import { toast } from '../components/Toast';
import { getCharacter } from '../engine/avatar/characters';
import * as THREE from 'three';
import { CameraRig } from '../engine/camera/CameraRig';

export function Presets() {
  const active = useSim((s) => s.activePreset);
  const custom = useSim((s) => s.customPreset);
  const p = QUICK_PRESETS.find((x) => x.id === active);
  return (
    <div className="mx-auto grid max-w-[1200px] gap-3 px-2 py-3 md:px-4 lg:grid-cols-[360px_1fr]" data-testid="screen-presets">
      <div className="space-y-3">
        <h1 className="px-1 font-display text-2xl font-bold">Preset Library</h1>
        <Viewport className="h-[44dvh] min-h-[300px]" strip={false} />
      </div>
      <div className="space-y-3 lg:pt-10">
        <PresetList grid />
        <GlassPanel title={`Active: ${p?.label ?? 'Custom'}`} icon={Layers}>
          <p className="mb-2 text-[13px] text-mist">{p?.description}</p>
          <table className="w-full text-[12.5px]">
            <tbody>
              {PHYSICS_SLIDERS.map((s) => {
                const v = active === 'custom' ? custom?.physics[s.key] : p?.physics[s.key];
                return (
                  <tr key={s.key} className="border-t border-white/5">
                    <td className="py-1 text-mist">{s.label}</td>
                    <td className="py-1 text-right tabular-nums">{v === undefined ? 'default' : `${v}${s.unit ? ` ${s.unit}` : ''}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {active === 'custom' && !custom && <p className="mt-2 text-[12px] text-gold-soft">No custom preset saved yet — use “Save as Custom” in the Physics panel.</p>}
        </GlassPanel>
      </div>
    </div>
  );
}

export function Projects() {
  const [list, setList] = useState<SavedProject[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const loadSnapshot = useSim((s) => s.loadSnapshot);
  const refresh = useCallback(() => listProjects().then(setList), []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const saveCurrent = async () => {
    setBusy(true);
    try {
      const s = useSim.getState();
      const e = getEngine();
      let thumb = '';
      if (e) {
        const cam = new THREE.PerspectiveCamera(32, 0.66, 0.05, 60);
        const { position, target } = CameraRig.positionFor('front', e.actor?.dims.height ?? 1.7);
        cam.position.copy(position);
        cam.lookAt(target);
        thumb = e.renderToDataURL(cam, 160, 240);
      }
      const now = Date.now();
      const p: SavedProject = { id: newId(), name: name.trim() || `${getCharacter(s.characterId).name} · ${s.playback.mode}`, createdAt: now, updatedAt: now, thumbnail: thumb, state: snapshotState(s) };
      await saveProject(p);
      setName('');
      toast('Project saved on this device');
      refresh();
    } catch (err) {
      toast(`Save failed: ${(err as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1100px] space-y-3 px-2 py-3 md:px-4" data-testid="screen-projects">
      <h1 className="px-1 font-display text-2xl font-bold">Saved Projects</h1>
      <GlassPanel title="Save current scene" icon={Save}>
        <div className="flex flex-wrap gap-2">
          <input data-testid="project-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name" className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm" />
          <button data-testid="project-save" disabled={busy} onClick={saveCurrent} className="btn-neon flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50">
            <Save className="h-4 w-4" /> Save
          </button>
          <label className="btn-ghost flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-sm">
            <Upload className="h-4 w-4" /> Import
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              data-testid="project-import"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const data = JSON.parse(await f.text()) as SavedProject;
                  if (!data || typeof data !== 'object' || !data.state) throw new Error('Not an AIEC project file');
                  await saveProject({ ...data, id: newId(), updatedAt: Date.now(), createdAt: data.createdAt ?? Date.now(), name: data.name ?? 'Imported project', thumbnail: data.thumbnail ?? '' });
                  toast('Project imported');
                  refresh();
                } catch (err) {
                  toast(`Import failed: ${(err as Error).message}`, 'error');
                }
                e.target.value = '';
              }}
            />
          </label>
        </div>
        <div className="mt-2 flex items-center gap-2 text-[12px] text-mist">
          {cloudConfigured ? <Cloud className="h-4 w-4 text-gold" /> : <CloudOff className="h-4 w-4" />}
          {cloudConfigured ? (
            <>
              Cloud sync available.
              <button
                className="text-neon-soft underline"
                onClick={async () => {
                  try {
                    const remote = await pullProjects();
                    for (const r of remote) await saveProject(r);
                    toast(`Pulled ${remote.length} project(s)`);
                    refresh();
                  } catch (err) {
                    toast((err as Error).message, 'error');
                  }
                }}
              >
                Pull from cloud
              </button>
            </>
          ) : (
            'Cloud sync is not configured in this build — projects stay on this device (IndexedDB).'
          )}
        </div>
      </GlassPanel>
      {list.length === 0 ? (
        <p className="px-1 text-sm text-mist" data-testid="projects-empty">
          No saved projects yet.
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="project-list">
          {list.map((p) => (
            <li key={p.id} className="glass overflow-hidden">
              {p.thumbnail ? <img src={p.thumbnail} alt="" className="h-40 w-full object-cover" /> : <div className="h-40 bg-white/5" />}
              <div className="space-y-2 p-2">
                <div className="truncate text-sm font-medium">{p.name}</div>
                <div className="text-[11px] text-mist">{new Date(p.updatedAt).toLocaleString()}</div>
                <div className="flex flex-wrap gap-1">
                  <button
                    data-testid="project-open"
                    className="btn-neon flex items-center gap-1 rounded-lg px-2 py-1 text-[12px]"
                    onClick={() => {
                      loadSnapshot(p.state);
                      toast(`Loaded “${p.name}”`);
                      nav('/studio');
                    }}
                  >
                    <FolderOpen className="h-3.5 w-3.5" /> Open
                  </button>
                  <button
                    aria-label="Rename"
                    className="btn-ghost rounded-lg px-2 py-1"
                    onClick={async () => {
                      const n = prompt('Rename project', p.name);
                      if (n) {
                        await saveProject({ ...p, name: n, updatedAt: Date.now() });
                        refresh();
                      }
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button aria-label="Download JSON" className="btn-ghost rounded-lg px-2 py-1" onClick={() => downloadBlob(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }), `${p.name.replace(/\W+/g, '-')}.aiec.json`)}>
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  {cloudConfigured && (
                    <button
                      aria-label="Sync to cloud"
                      className="btn-ghost rounded-lg px-2 py-1"
                      onClick={async () => {
                        try {
                          await pushProject(p);
                          toast('Synced');
                        } catch (err) {
                          toast((err as Error).message, 'error');
                        }
                      }}
                    >
                      <Cloud className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    aria-label="Delete"
                    data-testid="project-delete"
                    className="btn-ghost rounded-lg px-2 py-1 text-neon-soft"
                    onClick={async () => {
                      if (!confirm(`Delete “${p.name}”?`)) return;
                      await deleteProject(p.id);
                      refresh();
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
