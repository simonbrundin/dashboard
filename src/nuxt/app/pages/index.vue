<script setup lang="ts">
import type { Component } from 'vue'
import {
  HomeFluxStatus,
  HomePxeStatus,
  HomeTokenUsage,
  HomeUptimeKuma,
  TalosClusterOverview
} from '#components'
import { moveWidget, normalizeWidgetOrder } from '~/utils/widgetOrder'

interface HomeWidget {
  id: string
  title: string
  component: Component
}

/**
 * Widgetarna på startsidan. Ordningen här är standardordningen - den som
 * användaren själv väljer sparas i en cookie och läses tillbaka vid render.
 */
const WIDGETS: HomeWidget[] = [
  {
    id: 'uptime',
    title: 'System Status',
    component: HomeUptimeKuma
  },
  {
    id: 'flux',
    title: 'Flux',
    component: HomeFluxStatus
  },
  {
    id: 'pxe',
    title: 'PXE',
    component: HomePxeStatus
  },
  {
    id: 'talos',
    title: 'Talos-klustret',
    component: TalosClusterOverview
  },
  {
    id: 'tokens',
    title: 'Token-användning',
    component: HomeTokenUsage
  }
]

const WIDGET_IDS = WIDGETS.map(widget => widget.id)
const WIDGET_BY_ID = new Map(WIDGETS.map(widget => [widget.id, widget]))

interface PlacedWidget extends HomeWidget {
  /** Platsen i den ordning användaren valt, 0 = först. */
  position: number
}

/**
 * Sparad ordning. Cookien läses redan på servern, så sidan renderas i rätt
 * ordning direkt och ingen omkastning sker vid hydrering.
 */
const savedOrder = useCookie<string[]>('dashboard_home_widget_order', {
  default: () => [],
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax',
  path: '/'
})

const widgets = computed(() =>
  normalizeWidgetOrder(savedOrder.value, WIDGET_IDS)
    .map((id, position) => {
      const widget = WIDGET_BY_ID.get(id)
      return widget ? { ...widget, position } : null
    })
    .filter((widget): widget is PlacedWidget => widget !== null)
)

/**
 * Två kolumner som staplas oberoende av varandra, så att ett högt kort inte
 * tvingar kortet bredvid att bli lika högt. Ordningen är fortfarande en enda
 * lista: jämna platser hamnar till vänster, udda till höger. På smala skärmar
 * blir kolumnerna `display: contents` och korten ligger kvar i listordning.
 */
const columns = computed(() => [
  widgets.value.filter(widget => widget.position % 2 === 0),
  widgets.value.filter(widget => widget.position % 2 === 1)
])

const draggedId = ref<string | null>(null)
const dropTargetId = ref<string | null>(null)

/** Knappar och fält ska gå att klicka i utan att kortet börjar dras. */
function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element
    && Boolean(target.closest('button, a, input, select, textarea, [role="button"]'))
}

function startDrag(event: DragEvent, id: string) {
  if (isInteractiveTarget(event.target)) {
    event.preventDefault()
    return
  }

  draggedId.value = id
  dropTargetId.value = null
  event.dataTransfer?.setData('text/plain', id)

  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function dragOver(id: string) {
  if (!draggedId.value || draggedId.value === id) return
  dropTargetId.value = id
}

function dragLeave(event: DragEvent, id: string) {
  const element = event.currentTarget as HTMLElement | null
  const next = event.relatedTarget

  if (element && next instanceof Node && element.contains(next)) return
  if (dropTargetId.value === id) dropTargetId.value = null
}

function drop(id: string) {
  if (draggedId.value) {
    savedOrder.value = moveWidget(
      normalizeWidgetOrder(savedOrder.value, WIDGET_IDS),
      draggedId.value,
      id
    )
  }

  resetDrag()
}

function resetDrag() {
  draggedId.value = null
  dropTargetId.value = null
}
</script>

<template>
  <UDashboardPanel id="home">
    <template #header>
      <UDashboardNavbar title="Start">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start home-content">
        <div
          v-for="(column, columnIndex) in columns"
          :key="columnIndex"
          class="flex flex-col gap-4 max-lg:contents"
        >
          <div
            v-for="widget in column"
            :key="widget.id"
            class="widget"
            :class="{
              'widget--dragging': draggedId === widget.id,
              'widget--drop-target': dropTargetId === widget.id
            }"
            :style="{ order: widget.position }"
            draggable="true"
            @dragstart="startDrag($event, widget.id)"
            @dragend="resetDrag"
            @dragover.prevent="dragOver(widget.id)"
            @dragleave="dragLeave($event, widget.id)"
            @drop.prevent="drop(widget.id)"
          >
            <span class="widget-handle" :title="`Dra för att flytta ${widget.title}`">
              <UIcon name="i-lucide-grip-horizontal" class="size-4" />
            </span>
            <component :is="widget.component" />
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
.home-content {
  overflow: visible !important;
}

.home-content > * {
  overflow: visible !important;
  max-height: none !important;
}

.home-content .widget {
  overflow: visible !important;
  max-height: none !important;
}

.widget {
  position: relative;
  cursor: grab;
  transition: opacity 0.15s ease;
}

.widget--dragging {
  cursor: grabbing;
  opacity: 0.4;
}

.widget--drop-target {
  border-radius: var(--ui-radius, 0.5rem);
  outline: 2px dashed var(--ui-primary);
  outline-offset: 4px;
}

.widget-handle {
  position: absolute;
  top: -0.5rem;
  left: 50%;
  z-index: 10;
  display: flex;
  padding: 0.125rem 0.5rem;
  translate: -50% 0;
  border-radius: 9999px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg);
  color: var(--ui-text-muted);
  opacity: 0;
  transition: opacity 0.15s ease;
}

.widget:hover .widget-handle,
.widget--dragging .widget-handle {
  opacity: 1;
}
</style>
