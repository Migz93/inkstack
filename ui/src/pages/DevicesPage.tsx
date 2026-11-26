import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api, Device } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Plus, Play, RefreshCw, Trash2, Settings } from 'lucide-react';

export function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newDeviceName, setNewDeviceName] = useState('');
  const [generatingId, setGeneratingId] = useState<string | null>(null);

  useEffect(() => {
    loadDevices();
  }, []);

  async function loadDevices() {
    try {
      const data = await api.getDevices();
      setDevices(data);
    } catch (err) {
      console.error('Failed to load devices:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleAddDevice(e: React.FormEvent) {
    e.preventDefault();
    if (!newDeviceName.trim()) return;

    try {
      await api.createDevice({ name: newDeviceName });
      setNewDeviceName('');
      setShowAddForm(false);
      await loadDevices();
    } catch (err) {
      console.error('Failed to create device:', err);
    }
  }

  async function handleGenerate(deviceId: string) {
    setGeneratingId(deviceId);
    try {
      await api.generateDevice(deviceId);
      await loadDevices();
    } catch (err) {
      console.error('Generation failed:', err);
    } finally {
      setGeneratingId(null);
    }
  }

  async function handleDelete(deviceId: string) {
    if (!confirm('Are you sure you want to delete this device?')) return;

    try {
      await api.deleteDevice(deviceId);
      await loadDevices();
    } catch (err) {
      console.error('Failed to delete device:', err);
    }
  }

  async function handleToggleEnabled(device: Device) {
    try {
      await api.updateDevice(device.id, { enabled: !device.enabled });
      await loadDevices();
    } catch (err) {
      console.error('Failed to update device:', err);
    }
  }

  if (loading) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Devices</h1>
          <p className="mt-1 text-sm text-muted-foreground">Manage your e-ink display devices</p>
        </div>
        <Button onClick={() => setShowAddForm(true)}>
          <Plus className="mr-2 h-4 w-4" />
          Add Device
        </Button>
      </div>

      {showAddForm && (
        <Card>
          <CardHeader>
            <CardTitle>Add New Device</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddDevice} className="flex gap-4">
              <div className="flex-1">
                <Label htmlFor="deviceName" className="sr-only">Device Name</Label>
                <Input
                  id="deviceName"
                  placeholder="Device name"
                  value={newDeviceName}
                  onChange={(e) => setNewDeviceName(e.target.value)}
                  required
                />
              </div>
              <Button type="submit">Create</Button>
              <Button type="button" variant="outline" onClick={() => setShowAddForm(false)}>
                Cancel
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {devices.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-muted-foreground mb-4">No devices configured yet</p>
            <Button onClick={() => setShowAddForm(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Add Your First Device
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {devices.map((device) => (
            <Card key={device.id}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-lg">{device.name}</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      {device.screenCount || 0} screen(s)
                    </p>
                  </div>
                  <button
                    onClick={() => handleToggleEnabled(device)}
                    className={`px-2 py-1 rounded-sm text-xs font-medium ${
                      device.enabled
                        ? 'bg-green-100 text-green-800 hover:bg-green-200'
                        : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
                    }`}
                  >
                    {device.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {device.screens && device.screens.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {device.screens.map((screen) => (
                        <span
                          key={screen.id}
                          className="px-2 py-1 bg-muted rounded-sm text-xs"
                        >
                          {screen.name} ({screen.width}×{screen.height})
                        </span>
                      ))}
                    </div>
                  )}

                  {device.latestRun && (
                    <div className="text-xs text-muted-foreground">
                      Last run: {new Date(device.latestRun.startedAt).toLocaleString()}
                      <span className={`ml-2 ${
                        device.latestRun.status === 'success'
                          ? 'text-green-600'
                          : device.latestRun.status === 'failed'
                          ? 'text-red-600'
                          : 'text-yellow-600'
                      }`}>
                        ({device.latestRun.status})
                      </span>
                    </div>
                  )}

                  <div className="flex gap-2 pt-2">
                    <Link to={`/devices/${device.id}`}>
                      <Button
                        variant="outline"
                        size="sm"
                        title="Configure device"
                        aria-label="Configure device"
                      >
                        <Settings className="h-4 w-4" />
                      </Button>
                    </Link>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleGenerate(device.id)}
                      disabled={generatingId === device.id}
                      title="Generate now"
                      aria-label="Generate now"
                    >
                      {generatingId === device.id ? (
                        <RefreshCw className="h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleDelete(device.id)}
                      className="text-destructive hover:text-destructive"
                      title="Delete device"
                      aria-label="Delete device"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
