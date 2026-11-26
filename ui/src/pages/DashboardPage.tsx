import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api, Device, Diagnostics } from '../lib/api';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Monitor, Database, Palette, Play, RefreshCw } from 'lucide-react';

export function DashboardPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [generationError, setGenerationError] = useState('');
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    try {
      const [devicesData, diagData] = await Promise.all([
        api.getDevices(),
        api.getDiagnostics(),
      ]);
      setDevices(devicesData);
      setDiagnostics(diagData);
    } catch (err) {
      console.error('Failed to load dashboard data:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleGenerateAll() {
    setGenerationError('');
    setGenerating(true);
    try {
      await api.generateAll();
      await loadData();
    } catch (err) {
      setGenerationError(err instanceof Error ? err.message : 'Generation failed.');
      await loadData();
    } finally {
      setGenerating(false);
    }
  }

  if (loading) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  const enabledDevices = devices.filter(d => d.enabled);
  const totalScreens = devices.reduce((sum, d) => sum + (d.screenCount || 0), 0);

  return (
    <div className="space-y-6">
      {generationError && <p role="alert" className="text-destructive">{generationError}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">Overview of your Inkstack setup</p>
        </div>
        <Button onClick={handleGenerateAll} disabled={generating}>
          {generating ? (
            <>
              <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              Generating...
            </>
          ) : (
            <>
              <Play className="mr-2 h-4 w-4" />
              Generate All
            </>
          )}
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Devices</CardTitle>
            <Monitor className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{devices.length}</div>
            <p className="text-xs text-muted-foreground">
              {enabledDevices.length} enabled
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Screens</CardTitle>
            <Monitor className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalScreens}</div>
            <p className="text-xs text-muted-foreground">
              across all devices
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Sources</CardTitle>
            <Database className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{diagnostics?.sources.enabled || 0}</div>
            <p className="text-xs text-muted-foreground">
              {diagnostics?.sources.total || 0} available
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Templates</CardTitle>
            <Palette className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{diagnostics?.templates.enabled || 0}</div>
            <p className="text-xs text-muted-foreground">
              {diagnostics?.templates.total || 0} available
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Recent Devices</CardTitle>
            <CardDescription>Your configured e-ink displays</CardDescription>
          </CardHeader>
          <CardContent>
            {devices.length === 0 ? (
              <div className="text-center py-6">
                <p className="text-muted-foreground mb-4">No devices configured yet</p>
                <Link to="/devices">
                  <Button>Add Device</Button>
                </Link>
              </div>
            ) : (
              <div className="space-y-4">
                {devices.slice(0, 5).map((device) => (
                  <Link
                    key={device.id}
                    to={`/devices/${device.id}`}
                    className="flex items-center justify-between p-3 rounded-lg border hover:bg-muted transition-colors"
                  >
                    <div>
                      <div className="font-medium">{device.name}</div>
                      <div className="text-sm text-muted-foreground">
                        {device.screenCount || 0} screen(s)
                      </div>
                    </div>
                    <div className={`px-2 py-1 rounded-sm text-xs ${
                      device.enabled
                        ? 'bg-green-100 text-green-800'
                        : 'bg-gray-100 text-gray-800'
                    }`}>
                      {device.enabled ? 'Enabled' : 'Disabled'}
                    </div>
                  </Link>
                ))}
                {devices.length > 5 && (
                  <Link to="/devices" className="block text-center text-sm text-primary hover:underline">
                    View all {devices.length} devices
                  </Link>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>System Status</CardTitle>
            <CardDescription>InkStack health information</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm">Playwright</span>
                <span className={`px-2 py-1 rounded-sm text-xs ${
                  diagnostics?.playwright.available
                    ? 'bg-green-100 text-green-800'
                    : 'bg-red-100 text-red-800'
                }`}>
                  {diagnostics?.playwright.available ? 'Available' : 'Unavailable'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">Node.js</span>
                <span className="text-sm text-muted-foreground">
                  {diagnostics?.environment.nodeVersion || 'Unknown'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">Platform</span>
                <span className="text-sm text-muted-foreground">
                  {diagnostics?.environment.platform || 'Unknown'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">Built-in Providers</span>
                <span className="text-sm text-muted-foreground">
                  {diagnostics?.sources.builtIn || 0}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">Built-in Templates</span>
                <span className="text-sm text-muted-foreground">
                  {diagnostics?.templates.builtIn || 0}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
