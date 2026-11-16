import { useState, useEffect } from 'react';
import { api, TemplatePlugin } from '../lib/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';

export function TemplatesPage() {
  const [templates, setTemplates] = useState<TemplatePlugin[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadTemplates();
  }, []);

  async function loadTemplates() {
    try {
      const data = await api.getTemplatePlugins();
      setTemplates(data);
    } catch (err) {
      console.error('Failed to load templates:', err);
    } finally {
      setLoading(false);
    }
  }

  if (loading) {
    return <div className="text-muted-foreground">Loading...</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Templates</h1>
        <p className="text-muted-foreground">Available display templates for your screens</p>
      </div>

      {templates.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-muted-foreground">No templates available</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {templates.map((template) => (
            <Card key={template.id}>
              <CardHeader>
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-lg">{template.name}</CardTitle>
                    <CardDescription>{template.description}</CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <span className={`px-2 py-1 rounded-sm text-xs ${
                      template.isBuiltIn
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-purple-100 text-purple-800'
                    }`}>
                      {template.isBuiltIn ? 'Built-in' : 'Custom'}
                    </span>
                    <span className={`px-2 py-1 rounded-sm text-xs ${
                      template.enabled
                        ? 'bg-green-100 text-green-800'
                        : 'bg-gray-100 text-gray-800'
                    }`}>
                      {template.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <h4 className="text-sm font-medium mb-2">Provider Slots</h4>
                  {template.slots.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No provider slots</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {template.slots.map((slot) => (
                        <span
                          key={slot.slotId}
                          className="px-2 py-1 bg-muted rounded-sm text-xs"
                        >
                          {slot.label || slot.slotId} ({slot.category})
                          {slot.min > 0 && <span className="text-destructive ml-1">*</span>}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {template.settings.length > 0 && (
                  <div>
                    <h4 className="text-sm font-medium mb-2">Settings</h4>
                    <div className="text-sm text-muted-foreground">
                      {template.settings.length} configurable option(s)
                    </div>
                  </div>
                )}

                <div className="text-xs text-muted-foreground">
                  Version: {template.version}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
