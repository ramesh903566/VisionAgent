// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../extension/shared/constants';
import { DEFAULT_VOICE_AGENT_SETTINGS } from '../../extension/shared/voice-agent-settings';
import { SettingsView } from '../../extension/sidepanel/src/components/SettingsView';
import { ConnectAIProviderModal } from '../../extension/sidepanel/src/components/ConnectAIProviderModal';

const noConnectionTest = async () => ({ status: 'info' as const, message: 'Test unavailable.' });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Settings → Integrations streamlined layout & dual-LLM guards', () => {
  it('hides the right drawer initially, removes duplicate cloud provider dropdown, and uses #3B82F6 accents', () => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) =>
        key === STORAGE_KEYS.REMOTE_VISION_CONSENT ? JSON.stringify(true) : null,
      setItem: () => {},
    });

    const html = renderToStaticMarkup(
      React.createElement(SettingsView, {
        initialCategory: 'integrations',
        voiceAgentSettings: DEFAULT_VOICE_AGENT_SETTINGS,
        onVoiceAgentSettingsChange: () => {},
      })
    );

    // Right-hand drawer is hidden until a provider card is clicked
    expect(html).not.toContain('settings-summary');
    expect(html).not.toContain('Close provider configuration');

    // Duplicate Cloud Provider dropdown & demo footer noise removed from Integrations
    expect(html).not.toContain('Cloud Provider (API Key in Backend .env Only)');
    expect(html).not.toContain('UI Demo mode: Connects client perception adapter');

    // Streamlined 2-row AI Model Configuration
    expect(html).toContain('AI Model Configuration');
    expect(html).toContain('Local Privacy Model');
    expect(html).toContain('Mandatory • Ollama');
    expect(html).toContain('Task Reasoning Model');
    expect(html).toContain('Active Reasoning Model');
    expect(html).toContain('Auto (Local Ollama)');
    expect(html).toContain('Fallback to Local Ollama');

    // Key Source toggle resolves credential contradiction
    expect(html).toContain('Key Source:');
    expect(html).toContain('Backend .env');
    expect(html).toContain('Browser Storage');

    // Both cloud consent checkboxes stay disabled & unchecked while no cloud model is active
    expect(html).toContain('Allow sanitized text context to cloud provider');
    expect(html).toContain('Allow sanitized screenshots to be processed remotely');
    expect(html).toContain('Activate a cloud model above to configure');
    expect(html).not.toContain('type="checkbox" checked=""');

    // Compact 2-column provider grid with one-line capability tags & electric blue accents
    expect(html).toContain('Multimodal &amp; Vision');
    expect(html).toContain('Reasoning &amp; Tool Use');
    expect(html).toContain('Local Runtime');
    expect(html).toContain('bg-[#3B82F6]');
    expect(html).toContain('Connect Provider');
  });

  it('places Client Perception Adapter readout inside Advanced Diagnostics', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
    });

    const html = renderToStaticMarkup(
      React.createElement(SettingsView, {
        initialCategory: 'advanced',
        voiceAgentSettings: DEFAULT_VOICE_AGENT_SETTINGS,
        onVoiceAgentSettingsChange: () => {},
      })
    );

    expect(html).toContain('Client Perception Adapter');
    expect(html).toContain('Local Adapter Ready');
  });

  it('renders Custom OpenAI-Compatible endpoint support and Backend .env alignment in ConnectAIProviderModal', () => {
    const htmlBackend = renderToStaticMarkup(
      React.createElement(ConnectAIProviderModal, {
        isOpen: true,
        onClose: () => {},
        providers: [],
        initialProviderId: 'gemini',
        keySource: 'backend_env',
        onConnect: () => {},
        onTestConnection: noConnectionTest,
      })
    );

    expect(htmlBackend).toContain('Custom OpenAI-Compatible');
    expect(htmlBackend).toContain('LM Studio, vLLM, OpenRouter');
    expect(htmlBackend).toContain('Backend .env Managed');
    expect(htmlBackend).toContain('bg-[#3B82F6]');
    expect(htmlBackend).not.toContain('Your API key is encrypted and stored securely on this device.');

    const htmlCustom = renderToStaticMarkup(
      React.createElement(ConnectAIProviderModal, {
        isOpen: true,
        onClose: () => {},
        providers: [],
        initialProviderId: 'custom',
        keySource: 'browser_storage',
        onConnect: () => {},
        onTestConnection: noConnectionTest,
      })
    );

    expect(htmlCustom).toContain('http://localhost:1234/v1');
    expect(htmlCustom).toContain('Custom model identifier');
  });

  it('uses a focused Ollama editor with a visible endpoint, compact metadata, and connected state', () => {
    const connectedOllama = {
      id: 'ollama' as const,
      name: 'Ollama',
      isConnected: true,
      activeModel: 'llama3.2-vision:latest',
      availableModels: ['llama3.2-vision:latest'],
      description: 'Run open-source models locally on your device.',
      longDescription: 'Local Ollama runtime.',
      apiKey: '',
      baseUrl: 'http://localhost:11434',
      isLocal: true,
      capabilities: [],
    };
    const html = renderToStaticMarkup(
      React.createElement(ConnectAIProviderModal, {
        isOpen: true,
        onClose: () => {},
        providers: [connectedOllama],
        initialProviderId: 'ollama',
        showProviderSwitcher: false,
        keySource: 'browser_storage',
        onConnect: () => {},
        onTestConnection: noConnectionTest,
      })
    );

    expect(html).toContain('Configure Ollama');
    expect(html).not.toContain('Google Gemini');
    expect(html).toContain('type="text"');
    expect(html).toContain('Local runtime · Vision supported · Zero cloud sync');
    expect(html).not.toContain('100% On-Device');
    expect(html).toContain('Save Changes');
  });

  it('shows connected indicators in the provider switcher', () => {
    const connectedOllama = {
      id: 'ollama' as const,
      name: 'Ollama',
      isConnected: true,
      activeModel: 'llama3.2-vision:latest',
      availableModels: ['llama3.2-vision:latest'],
      description: 'Local Ollama runtime.',
      longDescription: 'Local Ollama runtime.',
      apiKey: '',
      baseUrl: 'http://localhost:11434',
      isLocal: true,
      capabilities: [],
    };
    const html = renderToStaticMarkup(
      React.createElement(ConnectAIProviderModal, {
        isOpen: true,
        onClose: () => {},
        providers: [connectedOllama],
        initialProviderId: 'gemini',
        showProviderSwitcher: true,
        keySource: 'backend_env',
        onConnect: () => {},
        onTestConnection: noConnectionTest,
      })
    );

    expect(html).toContain('aria-label="Connected"');
    expect(html).toContain('bg-emerald-400');
  });

  it('shows connection test feedback inline beside the test button', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    const actEnvironment = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    const onTestConnection = vi.fn().mockResolvedValue({
      status: 'success',
      message: 'Connected in 42 ms · 3 models found',
    });

    try {
      await act(async () => {
        root.render(
          React.createElement(ConnectAIProviderModal, {
            isOpen: true,
            onClose: () => {},
            providers: [],
            initialProviderId: 'ollama',
            showProviderSwitcher: false,
            keySource: 'backend_env',
            onConnect: () => {},
            onTestConnection,
          })
        );
      });

      const testButton = Array.from(container.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('Test Connection')
      );
      expect(testButton).toBeDefined();
      await act(async () => {
        testButton?.click();
      });

      expect(onTestConnection).toHaveBeenCalledWith(
        'ollama',
        'llama3.2-vision:latest',
        'http://localhost:11434'
      );
      expect(container.querySelector('[role="status"]')?.textContent).toContain(
        'Connected in 42 ms · 3 models found'
      );
    } finally {
      await act(async () => root.unmount());
      container.remove();
      delete actEnvironment.IS_REACT_ACT_ENVIRONMENT;
    }
  });
});
