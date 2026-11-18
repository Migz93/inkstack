import { DeviceHardware } from '../components/DeviceHardware';
import { DeviceSettings } from '../components/DeviceSettings';
import { DeviceHistory } from '../components/DeviceHistory';
import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api, Device, Screen, TemplatePlugin, Source } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { ArrowLeft, Plus, Play, RefreshCw, Trash2, Settings, X } from 'lucide-react';

export function DeviceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [fonts, setFonts] = useState<string[]>([]);
  const [devicePanel, setDevicePanel] = useState<'settings' | 'history' | 'hardware' | null>(null);
  const [pageError, setPageError] = useState('');
  const [device, setDevice] = useState<Device | null>(null);
  const [screens, setScreens] = useState<Screen[]>([]);
  const [templates, setTemplates] = useState<TemplatePlugin[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [generatingScreens, setGeneratingScreens] = useState<Set<string>>(new Set());
  const [showAddScreen, setShowAddScreen] = useState(false);
  const [imageReloadKey, setImageReloadKey] = useState(0);
  const [editingScreen, setEditingScreen] = useState<Screen | null>(null);
  const [showScreenSettings, setShowScreenSettings] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState('Screen');
  const [newScreen, setNewScreen] = useState({
    name: '',
    width: 800,
    height: 480,
    templateId: '',
  });
  const [sourceLinks, setSourceLinks] = useState<Record<string, string[]>>({});
  const [templateSettings, setTemplateSettings] = useState<Record<string, unknown>>({});
  const [screenEditForm, setScreenEditForm] = useState<{
    name: string;
    width: number;
    height: number;
    templateId: string;
    fontFamilyOverride: string | null;
    baseBodyFontPx: number;
    einkProcessingEnabled: boolean;
    flipOutput: boolean;
    flipPreview: boolean;
  } | null>(null);

  useEffect(() => {
    if (id) loadData();
  }, [id]);

  async function loadData() {
    try {
      const [deviceData, screensData, templatesData, sourcesData, fontFamilies] = await Promise.all([
        api.getDevice(id!),
        api.getScreens(id!),
        api.getTemplatePlugins(),
        api.getSources(),
        api.getFonts(),
      ]);
      setDevice(deviceData);
      setScreens(screensData);
      setTemplates(templatesData.filter(t => t.enabled));
      setSources(sourcesData);
      setFonts(fontFamilies);
    } catch (err) {
      console.error('Failed to load device:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleGenerate() {
    if (!id) return;
    setPageError('');
    setGenerating(true);
    try {
      await api.generateDevice(id);
      await loadData();
      setImageReloadKey(prev => prev + 1);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Generation failed.');
      await loadData();
      setImageReloadKey(prev => prev + 1);
    } finally {
      setGenerating(false);
    }
  }

  async function handleGenerateScreen(screenId: string) {
    setPageError('');
    setGeneratingScreens(prev => new Set(prev).add(screenId));
    try {
      await api.generateScreen(screenId);
      setImageReloadKey(prev => prev + 1);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Screen generation failed.');
      setImageReloadKey(prev => prev + 1);
    } finally {
      setGeneratingScreens(prev => {
        const next = new Set(prev);
        next.delete(screenId);
        return next;
      });
    }
  }

  async function handleAddScreen(e: React.FormEvent) {
    e.preventDefault();
    setPageError('');
    if (!id || !newScreen.name || !newScreen.templateId) return;

    try {
      const screen = await api.createScreen(id, newScreen);
      setNewScreen({ name: '', width: 800, height: 480, templateId: '' });
      setShowAddScreen(false);
      handleEditScreen(screen);
      await loadData();
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Could not create screen.');
    }
  }

  async function handleSaveSources() {
    if (!editingScreen) return;
    setPageError('');

    try {
      const links: { slotId: string; sourceId: string }[] = [];
      Object.entries(sourceLinks).forEach(([slotId, sourceIds]) => {
        sourceIds.forEach(sourceId => {
          links.push({ slotId, sourceId });
        });
      });

      await api.setScreenSources(editingScreen.id, links);
      setEditingScreen(null);
      await loadData();
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Could not assign sources.');
    }
  }

  function handleEditScreen(screen: Screen) {
    setEditingScreen(screen);
    const links: Record<string, string[]> = {};
    if (screen.sourceLinks) {
      screen.sourceLinks.forEach(link => {
        if (!links[link.slotId]) links[link.slotId] = [];
        links[link.slotId].push(link.sourceId);
      });
    }
    setSourceLinks(links);
    setTemplateSettings(screen.templateSettings || {});
    setShowScreenSettings(false);
  }

  function openScreenSettings() {
    if (!editingScreen) return;
    setScreenEditForm({
      name: editingScreen.name,
      width: editingScreen.width,
      height: editingScreen.height,
      templateId: editingScreen.templateId,
      fontFamilyOverride: editingScreen.fontFamilyOverride,
      baseBodyFontPx: editingScreen.baseBodyFontPx,
      einkProcessingEnabled: editingScreen.einkProcessingEnabled ?? false,
      flipOutput: editingScreen.flipOutput ?? false,
      flipPreview: editingScreen.flipPreview ?? true,
    });
    setActiveSettingsTab('Screen');
    setShowScreenSettings(true);
  }

  async function handleSaveScreenSettings() {
    if (!editingScreen || !screenEditForm) return;
    setPageError('');

    try {
      // Save both screen properties and template settings
      await api.updateScreen(editingScreen.id, {
        ...screenEditForm,
        templateSettings,
      });
      setShowScreenSettings(false);
      setScreenEditForm(null);
      await loadData();
      // Reload editing screen with updated data
      const updatedScreens = await api.getScreens(id!);
      const updatedScreen = updatedScreens.find(s => s.id === editingScreen.id);
      if (updatedScreen) {
        handleEditScreen(updatedScreen);
      }
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Could not save screen settings.');
    }
  }

  function getTemplateSettings(templateId: string) {
    const template = templates.find(t => t.id === templateId);
    return template?.settings || [];
  }

  function getSettingsByGroup(templateId: string, group: string) {
    const allSettings = getTemplateSettings(templateId);
    return allSettings.filter((s: any) => (s.group || 'General') === group);
  }

  function getSettingsGroups(templateId: string): string[] {
    const allSettings = getTemplateSettings(templateId);
    const groups = new Set<string>();
    allSettings.forEach((s: any) => {
      groups.add(s.group || 'General');
    });
    return Array.from(groups);
  }

  function renderSettingField(setting: any) {
    const value = templateSettings[setting.id] ?? setting.default;

    switch (setting.type) {
      case 'boolean':
        return (
          <div key={setting.id} className="flex items-center justify-between py-2">
            <Label htmlFor={setting.id}>{setting.label}</Label>
            <input
              id={setting.id}
              type="checkbox"
              checked={value as boolean}
              onChange={(e) => setTemplateSettings({ ...templateSettings, [setting.id]: e.target.checked })}
              className="h-4 w-4"
            />
          </div>
        );

      case 'enum':
        return (
          <div key={setting.id} className="space-y-2">
            <Label htmlFor={setting.id}>{setting.label}</Label>
            <select
              id={setting.id}
              value={value as string}
              onChange={(e) => setTemplateSettings({ ...templateSettings, [setting.id]: e.target.value })}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              {setting.options.map((opt: string) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>
        );

      case 'number':
        return (
          <div key={setting.id} className="space-y-2">
            <Label htmlFor={setting.id}>{setting.label}</Label>
            <Input
              id={setting.id}
              type="number"
              value={value as number}
              onChange={(e) => setTemplateSettings({ ...templateSettings, [setting.id]: parseFloat(e.target.value) })}
            />
          </div>
        );

      case 'string':
      default:
        return (
          <div key={setting.id} className="space-y-2">
            <Label htmlFor={setting.id}>{setting.label}</Label>
            <Input
              id={setting.id}
              type="text"
              value={value as string}
              onChange={(e) => setTemplateSettings({ ...templateSettings, [setting.id]: e.target.value })}
            />
          </div>
        );
    }
  }

  function getTemplateSlots(templateId: string) {
    const template = templates.find(t => t.id === templateId);
    return template?.slots || [];
  }

  function getSourcesByCategory(category: string) {
    return sources.filter(p => p.category === category && p.enabled);
  }

  function toggleSource(slotId: string, sourceId: string, maxSlots: number) {
    setSourceLinks(prev => {
      const current = prev[slotId] || [];
      const index = current.indexOf(sourceId);

      if (index >= 0) {
        return { ...prev, [slotId]: current.filter(id => id !== sourceId) };
      } else {
        if (current.length >= maxSlots) return prev;
        return { ...prev, [slotId]: [...current, sourceId] };
      }
    });
  }

  async function handleDeleteScreen(screenId: string) {
    if (!confirm('Are you sure you want to delete this screen?')) return;

    try {
      await api.deleteScreen(screenId);
      await loadData();
    } catch (err) {
      console.error('Failed to delete screen:', err);
    }
  }


  if (loading) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  if (!device) {
    return <div className="text-destructive">Device not found</div>;
  }

  const baseUrl = window.location.origin;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link to="/devices">
          <Button variant="ghost" size="sm">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Devices
          </Button>
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" aria-expanded={devicePanel === 'settings'}
          onClick={() => setDevicePanel(devicePanel === 'settings' ? null : 'settings')}>
          Device settings
        </Button>
        <Button variant="outline" size="sm" aria-expanded={devicePanel === 'history'}
          onClick={() => setDevicePanel(devicePanel === 'history' ? null : 'history')}>
          Generation history
        </Button>
        <Button variant="outline" size="sm" aria-expanded={devicePanel === 'hardware'}
          onClick={() => setDevicePanel(devicePanel === 'hardware' ? null : 'hardware')}>
          Hardware
        </Button>
      </div>
      {devicePanel === 'hardware' && <DeviceHardware key={device.id} deviceId={device.id} screens={screens} />}
      {devicePanel === 'settings' && <DeviceSettings key={device.id} device={device} fonts={fonts} onSaved={loadData} />}
      {devicePanel === 'history' && <DeviceHistory key={imageReloadKey} deviceId={device.id} screens={screens} />}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{device.name} - Screens</h2>
        <div className="flex gap-2">
          <Button onClick={handleGenerate} disabled={generating} size="sm">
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
          <Button onClick={() => setShowAddScreen(true)} size="sm">
            <Plus className="mr-2 h-4 w-4" />
            Add Screen
          </Button>
        </div>
      </div>

      {showAddScreen && (
        <Card>
          <CardHeader>
            <CardTitle>Add New Screen</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddScreen} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="screenName">Screen Name</Label>
                  <Input
                    id="screenName"
                    value={newScreen.name}
                    onChange={(e) => setNewScreen({ ...newScreen, name: e.target.value })}
                    placeholder="e.g., main, calendar"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="template">Template</Label>
                  <select
                    id="template"
                    value={newScreen.templateId}
                    onChange={(e) => setNewScreen({ ...newScreen, templateId: e.target.value })}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    required
                  >
                    <option value="">Select template...</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="width">Width (px)</Label>
                  <Input
                    id="width"
                    type="number"
                    value={newScreen.width}
                    onChange={(e) => setNewScreen({ ...newScreen, width: parseInt(e.target.value) })}
                    min={100}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="height">Height (px)</Label>
                  <Input
                    id="height"
                    type="number"
                    value={newScreen.height}
                    onChange={(e) => setNewScreen({ ...newScreen, height: parseInt(e.target.value) })}
                    min={100}
                    required
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <Button type="submit">Create Screen</Button>
                <Button type="button" variant="outline" onClick={() => setShowAddScreen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {screens.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {screens.map((screen) => (
            <Card key={screen.id}>
              <CardContent className="pt-6">
                <div className="flex items-start justify-between mb-4">
                  <div>
                    <CardTitle className="text-lg">{screen.name}</CardTitle>
                    <CardDescription>
                      {screen.width}×{screen.height} • {screen.templateId}
                    </CardDescription>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleGenerateScreen(screen.id)}
                      disabled={generatingScreens.has(screen.id)}
                      title="Generate this screen"
                      aria-label="Generate this screen"
                    >
                      {generatingScreens.has(screen.id) ? (
                        <RefreshCw className="h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleEditScreen(screen)}
                      title="Configure screen"
                      aria-label="Configure screen"
                    >
                      <Settings className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleDeleteScreen(screen.id)}
                      title="Delete screen"
                      aria-label="Delete screen"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {/* Screen Preview */}
                <div className="mb-4">
                  <img
                    key={imageReloadKey}
                    src={`${baseUrl}/images/${screen.publicToken}.png?t=${imageReloadKey}`}
                    alt={`Preview of ${screen.name}`}
                    className="w-full h-auto border rounded-sm cursor-pointer hover:opacity-80 transition-opacity"
                    style={{
                      transform: screen.flipOutput && screen.flipPreview ? 'rotate(180deg)' : 'none'
                    }}
                    onClick={() => window.open(`${baseUrl}/images/${screen.publicToken}.png`, '_blank')}
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.display = 'none';
                    }}
                  />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {pageError && <p role="alert" className="text-destructive">{pageError}</p>}

      {editingScreen && !showScreenSettings && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Configure Screen: {editingScreen.name}</CardTitle>
                  <CardDescription>
                    Select sources for template slots
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={openScreenSettings}
                    title="Screen Settings"
                    aria-label="Screen Settings"
                  >
                    <Settings className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditingScreen(null)}
                    title="Close"
                    aria-label="Close"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {getTemplateSlots(editingScreen.templateId).map(slot => {
                const availableSources = getSourcesByCategory(slot.category);
                const selectedSources = sourceLinks[slot.slotId] || [];

                return (
                  <div key={slot.slotId} className="space-y-3">
                    <div>
                      <Label className="text-base">{slot.label || slot.slotId}</Label>
                      <p className="text-sm text-muted-foreground">
                        Category: {slot.category} • Min: {slot.min} Max: {slot.max}
                      </p>
                    </div>

                    {availableSources.length === 0 ? (
                      <p className="text-sm text-muted-foreground italic">
                        No {slot.category} sources available. Create one in the Sources page.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {availableSources.map(source => {
                          const isSelected = selectedSources.includes(source.id);
                          const canSelect = selectedSources.length < slot.max;

                          return (
                            <div
                              key={source.id}
                              className={`p-3 border rounded-lg cursor-pointer transition-colors ${
                                isSelected
                                  ? 'border-primary bg-primary/5'
                                  : canSelect
                                  ? 'border-border hover:border-primary/50'
                                  : 'border-border opacity-50 cursor-not-allowed'
                              }`}
                              onClick={() => toggleSource(slot.slotId, source.id, slot.max)}
                            >
                              <div className="flex items-center justify-between">
                                <div>
                                  <p className="font-medium">{source.name}</p>
                                  <p className="text-sm text-muted-foreground">
                                    {source.providerId}
                                  </p>
                                </div>
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  readOnly
                                  className="h-4 w-4"
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex gap-2 pt-4 border-t">
                <Button onClick={handleSaveSources}>Save</Button>
                <Button variant="outline" onClick={() => setEditingScreen(null)}>
                  Cancel
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {showScreenSettings && editingScreen && screenEditForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <Card className="w-full max-w-3xl max-h-[90vh] flex flex-col">
            <CardHeader className="border-b">
              <div className="flex items-center justify-between">
                <CardTitle>Screen Settings: {editingScreen.name}</CardTitle>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowScreenSettings(false)}
                  title="Close"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </CardHeader>

            {/* Tabs */}
            <div className="border-b">
              <div className="flex overflow-x-auto">
                <button
                  onClick={() => setActiveSettingsTab('Screen')}
                  className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                    activeSettingsTab === 'Screen'
                      ? 'border-primary text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Screen
                </button>
                {getSettingsGroups(screenEditForm.templateId).map(group => (
                  <button
                    key={group}
                    onClick={() => setActiveSettingsTab(group)}
                    className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                      activeSettingsTab === group
                        ? 'border-primary text-primary'
                        : 'border-transparent text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {group}
                  </button>
                ))}
                <button
                  onClick={() => setActiveSettingsTab('Sharing')}
                  className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                    activeSettingsTab === 'Sharing'
                      ? 'border-primary text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Sharing
                </button>
              </div>
            </div>

            {/* Tab Content */}
            <CardContent className="flex-1 overflow-y-auto p-6">
              {activeSettingsTab === 'Screen' ? (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="screenNameEdit">Screen Name</Label>
                    <Input
                      id="screenNameEdit"
                      value={screenEditForm.name}
                      onChange={(e) => setScreenEditForm({ ...screenEditForm, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="screen-template-edit">Template</Label>
                    <select id="screen-template-edit" className="block rounded-md border bg-background p-2"
                      value={screenEditForm.templateId} onChange={event => {
                        const templateId = event.target.value;
                        setScreenEditForm({ ...screenEditForm, templateId });
                        setTemplateSettings(templateId === editingScreen.templateId ? editingScreen.templateSettings : {});
                      }}>
                      {!templates.some(template => template.id === editingScreen.templateId) && (
                        <option value={editingScreen.templateId}>{editingScreen.templateId} (disabled)</option>
                      )}
                      {templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
                    </select>
                    {screenEditForm.templateId !== editingScreen.templateId && (
                      <p className="text-sm text-muted-foreground">Changing the template clears the screen’s source assignments.</p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="widthEdit">Width (px)</Label>
                      <Input
                        id="widthEdit"
                        type="number"
                        value={screenEditForm.width}
                        onChange={(e) => setScreenEditForm({ ...screenEditForm, width: parseInt(e.target.value) })}
                        min={100}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="heightEdit">Height (px)</Label>
                      <Input
                        id="heightEdit"
                        type="number"
                        value={screenEditForm.height}
                        onChange={(e) => setScreenEditForm({ ...screenEditForm, height: parseInt(e.target.value) })}
                        min={100}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="fontFamily">Font Family</Label>
                    <Input
                      id="fontFamily"
                      list="screen-fonts"
                      value={screenEditForm.fontFamilyOverride || ''}
                      onChange={(e) => setScreenEditForm({ ...screenEditForm, fontFamilyOverride: e.target.value || null })}
                      placeholder={device.defaultFontFamily}
                    />
                    <datalist id="screen-fonts">
                      {fonts.map(family => <option key={family} value={family} />)}
                    </datalist>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="baseFontSize">Base Body Font Size (px)</Label>
                    <Input
                      id="baseFontSize"
                      type="number"
                      value={screenEditForm.baseBodyFontPx}
                      onChange={(e) => setScreenEditForm({ ...screenEditForm, baseBodyFontPx: parseInt(e.target.value) })}
                      min={8}
                      max={72}
                    />
                    <p className="text-xs text-muted-foreground">
                      Recommended: 600×400→20px, 800×480→24px, 1600×1200→22px
                    </p>
                  </div>

                  {/* eInk Processing Section */}
                  <div className="border-t pt-4 mt-4">
                    <h4 className="font-medium mb-3">eInk Image Processing</h4>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <Label htmlFor="einkProcessing">Enable eInk Processing</Label>
                          <p className="text-xs text-muted-foreground">
                            Apply palette quantization and dithering for color e-ink displays
                          </p>
                        </div>
                        <input
                          id="einkProcessing"
                          type="checkbox"
                          checked={screenEditForm.einkProcessingEnabled}
                          onChange={(e) => setScreenEditForm({ ...screenEditForm, einkProcessingEnabled: e.target.checked })}
                          className="h-4 w-4"
                        />
                      </div>

                      {screenEditForm.einkProcessingEnabled && (
                        <p className="text-sm text-muted-foreground">
                          LAB color space dithering with 6-color palette (black, white, red, green, blue, yellow)
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Rotation Section */}
                  <div className="border-t pt-4 mt-4">
                    <h4 className="font-medium mb-3">Rotation</h4>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <Label htmlFor="flipOutput">Flip Output Image</Label>
                          <p className="text-xs text-muted-foreground">
                            Rotate the generated image 180° for upside-down mounted displays
                          </p>
                        </div>
                        <input
                          id="flipOutput"
                          type="checkbox"
                          checked={screenEditForm.flipOutput}
                          onChange={(e) => setScreenEditForm({ ...screenEditForm, flipOutput: e.target.checked })}
                          className="h-4 w-4"
                        />
                      </div>

                      {screenEditForm.flipOutput && (
                        <div className="flex items-center justify-between">
                          <div>
                            <Label htmlFor="flipPreview">Flip Preview Back</Label>
                            <p className="text-xs text-muted-foreground">
                              Rotate the preview image back 180° so it displays correctly in the UI
                            </p>
                          </div>
                          <input
                            id="flipPreview"
                            type="checkbox"
                            checked={screenEditForm.flipPreview}
                            onChange={(e) => setScreenEditForm({ ...screenEditForm, flipPreview: e.target.checked })}
                            className="h-4 w-4"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : activeSettingsTab === 'Sharing' ? (
                <div className="space-y-4">
                  <h4 className="font-medium">Image link</h4>
                  <a className="block break-all underline" target="_blank" rel="noreferrer"
                    href={'/images/' + editingScreen.publicToken + '.png'}>
                    {window.location.origin + '/images/' + editingScreen.publicToken + '.png'}
                  </a>
                  <Button variant="outline" onClick={async () => {
                    const screen = editingScreen;
                    if (!window.confirm('Replace this link? The current link will stop working.')) return;
                    try {
                      const { publicToken } = await api.regenerateToken(screen.id);
                      setEditingScreen({ ...screen, publicToken });
                      await loadData();
                    } catch (error) {
                      setPageError(error instanceof Error ? error.message : 'Could not replace the link.');
                    }
                  }}>
                    Regenerate image link
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {getSettingsByGroup(screenEditForm.templateId, activeSettingsTab).map((setting: any) =>
                    renderSettingField(setting)
                  )}
                  {getSettingsByGroup(screenEditForm.templateId, activeSettingsTab).length === 0 && (
                    <p className="text-sm text-muted-foreground italic">
                      No settings available for this group.
                    </p>
                  )}
                </div>
              )}
            </CardContent>

            {/* Footer */}
            <div className="border-t p-4 flex gap-2">
              <Button onClick={handleSaveScreenSettings}>Save All Settings</Button>
              <Button variant="outline" onClick={() => setShowScreenSettings(false)}>
                Cancel
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
