import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type {
  ActivityMap,
  ActivityMapEdge,
  ActivityMapNode,
} from '@ops/core/api/operations.models';
import { LocaleService } from '@ops/core/i18n/locale.service';
import { LiveGraphComponent, mapEdgeClass, mapNodeClass } from './live-graph.component';

function node(nodeKey: string, overrides: Partial<ActivityMapNode> = {}): ActivityMapNode {
  return {
    nodeKey,
    activityType: 'MainActivity',
    name: nodeKey,
    x: 0,
    y: 0,
    state: 'Pending',
    future: null,
    ...overrides,
  };
}

function edge(from: string, to: string, overrides: Partial<ActivityMapEdge> = {}): ActivityMapEdge {
  return {
    fromNodeKey: from,
    toNodeKey: to,
    isDefault: false,
    conditional: false,
    future: false,
    ...overrides,
  };
}

/** A fork into two Task Types in progress together, then a decision that may close the request. */
const PARALLEL: ActivityMap = {
  currentNodeKeys: ['install', 'review'],
  nodes: [
    node('start', { activityType: 'Start', name: 'Start', state: 'Completed' }),
    node('fork', { activityType: 'ParallelGateway', x: 120, state: 'Completed' }),
    node('install', { name: 'Install meter', x: 260, y: -80, state: 'Active' }),
    node('review', { name: 'Review', x: 260, y: 80, state: 'Active' }),
    node('decide', { activityType: 'ExclusiveGateway', x: 560, future: 'Next' }),
    node('close', { name: 'Close', x: 720, future: 'Possible' }),
  ],
  edges: [
    edge('start', 'fork'),
    edge('fork', 'install'),
    edge('fork', 'review'),
    edge('install', 'decide', { future: true }),
    edge('review', 'decide', { future: true }),
    edge('decide', 'close', { future: true, conditional: true }),
  ],
};

describe('activity map classes', () => {
  it('paints a node by its own state, then outlines the path ahead', () => {
    expect(mapNodeClass(node('a', { state: 'Active' }))).toBe('live-node live-node--active');
    expect(mapNodeClass(node('a', { future: 'Next' }))).toBe(
      'live-node live-node--pending live-node--next',
    );
    expect(mapNodeClass(node('a', { state: 'Completed', future: 'Possible' }))).toBe(
      'live-node live-node--completed live-node--possible',
    );
    expect(mapNodeClass(node('a', { state: 'Stopped' }))).toBe('live-node live-node--stopped');
  });

  it('marks walked, leading-in, certain and decided connections apart', () => {
    const done = node('a', { state: 'Completed' });
    const active = node('b', { state: 'Active' });
    const ahead = node('c');
    expect(mapEdgeClass(edge('a', 'b'), done, active)).toBe('live-edge live-edge--active');
    expect(mapEdgeClass(edge('a', 'a2'), done, done)).toBe('live-edge live-edge--done');
    expect(mapEdgeClass(edge('b', 'c', { future: true }), active, ahead)).toBe(
      'live-edge live-edge--next',
    );
    expect(mapEdgeClass(edge('b', 'c', { future: true, conditional: true }), active, ahead)).toBe(
      'live-edge live-edge--possible',
    );
    expect(mapEdgeClass(edge('b', 'c'), node('b', { state: 'Failed' }), ahead)).toBe(
      'live-edge live-edge--failed',
    );
    expect(mapEdgeClass(edge('c', 'd'), ahead, node('d'))).toBe('live-edge');
  });
});

describe('LiveGraphComponent', () => {
  it('draws the map it is given, with every parallel current position', async () => {
    TestBed.configureTestingModule({
      imports: [LiveGraphComponent],
      providers: [
        {
          provide: LocaleService,
          useValue: { locale: signal('en'), t: (en: string) => en, name: (en: string) => en },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveGraphComponent);
    fixture.componentRef.setInput('map', PARALLEL);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-testid="map-current"]')!.textContent!.trim()).toBe(
      'Install meter · Review',
    );
    expect(el.querySelectorAll('[data-state="Active"]').length).toBe(2);
    expect(el.querySelector('[data-node="close"] rect')!.getAttribute('class')).toContain(
      'live-node--possible',
    );
    expect(el.querySelector('[data-node="decide"] polygon')!.getAttribute('class')).toContain(
      'live-node--next',
    );
    expect(el.querySelectorAll('path.live-edge--possible').length).toBe(1);
    expect(el.querySelectorAll('path.live-edge--next').length).toBe(2);
  });

  it('focuses a selected visit apart from the current positions, with its own status', async () => {
    TestBed.configureTestingModule({
      imports: [LiveGraphComponent],
      providers: [
        {
          provide: LocaleService,
          useValue: { locale: signal('en'), t: (en: string) => en, name: (en: string) => en },
        },
      ],
    });
    const fixture = TestBed.createComponent(LiveGraphComponent);
    fixture.componentRef.setInput('map', PARALLEL);
    // An earlier visit of a node that is current again: selected, but never called current.
    fixture.componentRef.setInput('selection', {
      nodeKey: 'install',
      label: 'Install meter · visit 1',
      status: 'Completed',
      isCurrent: false,
    });
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-testid="map-current"]')!.textContent!.trim()).toBe(
      'Install meter · Review',
    );
    expect(el.querySelector('[data-testid="map-selected"]')!.textContent).toContain(
      'Install meter · visit 1',
    );
    expect(el.querySelector('[data-testid="map-selected-state"]')!.textContent!.trim()).toBe(
      'Completed',
    );
    const install = el.querySelector('[data-node="install"] rect')!.getAttribute('class')!;
    expect(install).toContain('live-node--selected');
    expect(install).toContain('live-node--active');
    expect(el.querySelectorAll('.live-node--selected').length).toBe(1);
  });

  it('says so when the workflow has no diagram', async () => {
    TestBed.configureTestingModule({
      imports: [LiveGraphComponent],
      providers: [
        { provide: LocaleService, useValue: { locale: signal('en'), t: (en: string) => en } },
      ],
    });
    const fixture = TestBed.createComponent(LiveGraphComponent);
    fixture.componentRef.setInput('map', { currentNodeKeys: [], nodes: [], edges: [] });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'This workflow has no diagram.',
    );
  });
});
