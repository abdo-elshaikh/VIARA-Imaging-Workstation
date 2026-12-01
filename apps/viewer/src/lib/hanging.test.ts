import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROTOCOL_ID,
  getProtocolById,
  listProtocols,
  protocolForModality,
  resolveProtocol,
  type HangingProtocol,
} from './hanging';
import type { Study } from './dicom';

function studyWithModalities(modalities: string[], seriesModalities: string[] = []): Study {
  return {
    studyInstanceUID: '1.2.3',
    modalities,
    series: seriesModalities.map((modality, i) => ({
      seriesInstanceUID: `1.2.3.${i + 1}`,
      modality,
      images: [],
    })),
  };
}

function hasMprPane(protocol: HangingProtocol): boolean {
  return protocol.displaySets.some((d) => d.seriesSelector === 'mpr');
}

describe('hanging protocols (F1)', () => {
  it('CT study resolves to 2×2 with axial stack + MPR panes', () => {
    const protocol = resolveProtocol(studyWithModalities(['CT']));
    expect(protocol.layout).toBe('2x2');
    expect(protocol.displaySets).toHaveLength(4);
    expect(protocol.displaySets[0].seriesSelector).toBe('axial');
    expect(hasMprPane(protocol)).toBe(true);
  });

  it('MR study resolves to 2×2 multi-series', () => {
    const protocol = resolveProtocol(studyWithModalities(['MR']));
    expect(protocol.layout).toBe('2x2');
    expect(protocol.displaySets).toHaveLength(4);
    expect(protocol.displaySets[0].seriesSelector).toBe('first');
    expect(protocol.displaySets.slice(1).every((d) => d.seriesSelector === 'all')).toBe(true);
    expect(hasMprPane(protocol)).toBe(false);
  });

  it('DX study resolves to 1×1', () => {
    const protocol = resolveProtocol(studyWithModalities(['DX']));
    expect(protocol.layout).toBe('1x1');
    expect(protocol.displaySets).toHaveLength(1);
  });

  it('CR study resolves to 1×1 (same protocol family as DX)', () => {
    expect(resolveProtocol(studyWithModalities(['CR'])).layout).toBe('1x1');
  });

  it('US study resolves to 1×2', () => {
    const protocol = resolveProtocol(studyWithModalities(['US']));
    expect(protocol.layout).toBe('1x2');
    expect(protocol.displaySets).toHaveLength(2);
  });

  it('unknown modality resolves to the 1×1 default, never an error', () => {
    const protocol = resolveProtocol(studyWithModalities(['PT']));
    expect(protocol.id).toBe(DEFAULT_PROTOCOL_ID);
    expect(protocol.layout).toBe('1x1');
  });

  it('missing modality resolves to the 1×1 default, never an error', () => {
    expect(resolveProtocol(studyWithModalities([])).layout).toBe('1x1');
    expect(resolveProtocol(studyWithModalities([], [])).layout).toBe('1x1');
    expect(resolveProtocol(null).layout).toBe('1x1');
    expect(resolveProtocol(undefined).layout).toBe('1x1');
  });

  it('modality falls back to the first series modality when the study list is empty', () => {
    const study = studyWithModalities([], ['CT']);
    expect(resolveProtocol(study).layout).toBe('2x2');
  });

  it('modality match is case-insensitive ("ct" works)', () => {
    expect(resolveProtocol(studyWithModalities(['ct'])).layout).toBe('2x2');
    expect(resolveProtocol(studyWithModalities(['mr'])).layout).toBe('2x2');
    expect(protocolForModality('ct').id).toBe(protocolForModality('CT').id);
    expect(protocolForModality('us').layout).toBe('1x2');
  });

  it('protocolForModality returns the 1×1 default for unknown / missing modality', () => {
    expect(protocolForModality('ZZ').id).toBe(DEFAULT_PROTOCOL_ID);
    expect(protocolForModality('').id).toBe(DEFAULT_PROTOCOL_ID);
    expect(protocolForModality(null).id).toBe(DEFAULT_PROTOCOL_ID);
    expect(protocolForModality(undefined).id).toBe(DEFAULT_PROTOCOL_ID);
  });

  it('unknown protocol id lookup returns null', () => {
    expect(getProtocolById('no-such-protocol')).toBeNull();
    expect(getProtocolById('')).toBeNull();
    expect(getProtocolById(null)).toBeNull();
  });

  it('known protocol id lookup returns the protocol', () => {
    const protocol = getProtocolById('ct-2x2-mpr');
    expect(protocol).not.toBeNull();
    expect(protocol?.layout).toBe('2x2');
  });

  it('listProtocols returns every protocol including the default, each with a valid layout and slots', () => {
    const protocols = listProtocols();
    expect(protocols.length).toBeGreaterThanOrEqual(5);
    expect(protocols.map((p) => p.id)).toContain(DEFAULT_PROTOCOL_ID);
    for (const p of protocols) {
      expect(p.displaySets.length).toBeGreaterThan(0);
      expect(p.displaySets.every((d) => d.viewportSlot >= 0)).toBe(true);
    }
  });
});
