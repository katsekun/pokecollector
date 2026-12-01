import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { CatalogFilters, DEFAULT_FILTERS, queryCatalog, REGIONS } from '../../core/catalog-query';
import { Card, CollectionStatus, ILLUSTRATION_LABELS, parseEuroInput } from '../../core/collection';
import { CollectionStore } from '../../core/collection-store';
import { CardArt } from '../../shared/card-art';
import { Icon } from '../../shared/icon';
import { TcgdexBrowser } from './tcgdex-browser';
import { CardmarketPrice, TcgdexCatalog } from '../../core/tcgdex-catalog';
import { nationalNumber } from '../../core/pokemon-forms';

@Component({
  selector: 'app-card-detail-page',
  imports: [DatePipe, FormsModule, RouterLink, CardArt, Icon, TcgdexBrowser],
  templateUrl: './card-detail-page.html',
  styleUrl: './card-detail-page.scss',
})
export class CardDetailPage {
  protected readonly store = inject(CollectionStore);
  private readonly route = inject(ActivatedRoute);
  private readonly catalog = inject(TcgdexCatalog);
  private marketRequestId = 0;
  private readonly _params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly _queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly returnPaths: Record<string, string> = { deseos: '/deseos', albumes: '/albumes' };
  protected readonly returnPath = computed((): [string, Record<string, string>] => {
    const params = this._queryParams();
    const destination = params.get('from') === 'deseos' ? '/deseos' : '/';
    const catalogParams: Record<string, string> = {};
    for (const key of [
      'q',
      'generation',
      'status',
      'illustration',
      'language',
      'set',
      'available',
      'sort',
      'form',
      'advanced',
      'page',
    ]) {
      const value = params.get(key);
      if (value) catalogParams[key] = value;
    }
    return [destination, catalogParams];
  });
  protected readonly _pokemon = computed(() =>
    this.store._allSpecies().find((pokemon) => pokemon.id === Number(this._params().get('id'))),
  );
  protected readonly _entry = computed(() => this.store.entry(this._pokemon()?.id ?? 0));
  protected readonly nationalNumber = nationalNumber;
  protected readonly _siblings = computed(() => {
    const pokemon = this._pokemon();
    return pokemon
      ? this.store._allSpecies().filter((form) => nationalNumber(form) === nationalNumber(pokemon))
      : [];
  });
  protected readonly _remotePreview = signal<Card | null>(null);
  protected readonly _preview = computed(() => {
    const remote = this._remotePreview();
    if (remote?.speciesId === this._pokemon()?.id) return remote;
    return this._entry()?.card ?? null;
  });
  protected readonly _isSelected = computed(
    () => !!this._entry() && this._entry()?.card.id === this._preview()?.id,
  );
  protected readonly _paid = signal('');
  protected readonly _value = signal('');
  protected readonly _feedback = signal('');
  protected readonly _marketPrice = signal<CardmarketPrice | null>(null);
  protected readonly _marketStatus = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly illustrationLabels = ILLUSTRATION_LABELS;
  protected readonly regions = REGIONS;
  protected readonly _mutationPending = signal(false);
  protected readonly detailQueryParams = computed(() => {
    const params = this._queryParams();
    const result: Record<string, string> = {};
    for (const key of [
      'q',
      'generation',
      'status',
      'illustration',
      'language',
      'set',
      'available',
      'sort',
      'form',
      'advanced',
      'page',
    ]) {
      const value = params.get(key);
      if (value) result[key] = value;
    }
    if (params.get('from')) result['from'] = params.get('from')!;
    return result;
  });
  protected readonly filteredPosition = computed(() => {
    const params = this._queryParams();
    const integer = (key: string, fallback = 0): number => {
      const value = Number(params.get(key));
      return Number.isInteger(value) ? value : fallback;
    };
    const status = params.get('status');
    const sort = params.get('sort');
    const form = params.get('form');
    const filters: CatalogFilters = {
      ...DEFAULT_FILTERS,
      query: params.get('q') ?? '',
      generation: Math.min(20, Math.max(0, integer('generation'))),
      status:
        status === 'owned' || status === 'wanted' || status === 'selected' || status === 'missing'
          ? status
          : 'all',
      illustration: params.get('illustration') ?? '',
      language: params.get('language') ?? '',
      set: params.get('set') ?? '',
      availableOnly: params.get('available') === '1',
      sort: sort === 'name' || sort === 'art' ? sort : 'number',
      formType:
        form === 'default' || form === 'regional' || form === 'mega' || form === 'other'
          ? form
          : 'all',
    };
    const species = queryCatalog(
      this.store._allSpecies(),
      this.store._catalogCards(),
      this.store._entries(),
      params.get('from') === 'deseos' ? { ...filters, status: 'wanted' } : filters,
    );
    const currentId = this._pokemon()?.id;
    const index = species.findIndex((pokemon) => pokemon.id === currentId);
    return {
      previous: index > 0 ? species[index - 1] : null,
      next: index >= 0 && index < species.length - 1 ? species[index + 1] : null,
    };
  });

  public constructor() {
    effect((onCleanup) => {
      const card = this._preview();
      const requestId = ++this.marketRequestId;
      this._marketPrice.set(null);
      this._marketStatus.set('loading');
      if (card) void this.loadMarketPrice(card, requestId);
      onCleanup(() => {
        this.marketRequestId += 1;
      });
    });
    effect(() => {
      const entry = this._entry();
      this._paid.set(entry?.paidCents == null ? '' : (entry.paidCents / 100).toFixed(2));
      this._value.set(entry?.valueCents == null ? '' : (entry.valueCents / 100).toFixed(2));
    });
  }

  protected formatMarketPrice(amount: number | null): string {
    return amount === null
      ? 'No disponible'
      : new Intl.NumberFormat('es-ES', {
          style: 'currency',
          currency: 'EUR',
        }).format(amount);
  }

  protected retryMarketPrice(): void {
    const card = this._preview();
    if (card) void this.loadMarketPrice(card, ++this.marketRequestId);
  }

  protected cardmarketSearch(name: string, number: string): string {
    const url = new URL('https://www.cardmarket.com/es/Pokemon/Products/Search');
    url.searchParams.set('searchString', `${name} ${number}`);
    return url.href;
  }

  private async loadMarketPrice(card: Card, requestId: number): Promise<void> {
    this._marketPrice.set(null);
    this._marketStatus.set('loading');
    try {
      const price = await this.catalog.cardmarketPrice(card);
      if (requestId !== this.marketRequestId) return;
      this._marketPrice.set(price);
      this._marketStatus.set('ready');
    } catch {
      if (requestId === this.marketRequestId) this._marketStatus.set('error');
    }
  }

  protected showInitialCard(card: Card): void {
    if (!this._entry()) this._remotePreview.set(card);
  }

  protected choose(status?: CollectionStatus): void {
    if (this._mutationPending()) return;
    const card = this._preview();
    if (!card) return;
    if (
      (card.requiresFormConfirmation || this._entry()?.needsFormReview) &&
      !window.confirm(
        `TCGdex no identifica esta forma con seguridad. ¿Confirmas que la carta corresponde a ${this._pokemon()?.name}?`,
      )
    )
      return;
    const current = this._entry();
    if (
      current &&
      current.card.id !== card.id &&
      !window.confirm(
        '¿Sustituir tu carta elegida? La anterior, su estado y sus importes dejarán de formar parte de la colección.',
      )
    )
      return;
    this._mutationPending.set(true);
    try {
      if (this.store.selectCard({ ...card, requiresFormConfirmation: false }, status)) {
        const message = status
          ? { owned: 'Carta añadida a tu colección.', wanted: 'Carta añadida a tus deseos.' }[status]
          : 'Carta favorita elegida.';
        this._feedback.set(message);
      } else {
        this._feedback.set('No se pudo guardar el cambio. Comprueba el aviso mostrado.');
      }
    } finally {
      this._mutationPending.set(false);
    }
  }

  protected remove(): void {
    if (this._mutationPending()) return;
    const pokemon = this._pokemon();
    if (
      !pokemon ||
      !window.confirm('¿Eliminar esta selección y sus importes? También se quitará de tus álbumes.')
    )
      return;
    this._mutationPending.set(true);
    try {
      if (this.store.remove(pokemon.id)) this._feedback.set('Selección eliminada.');
      else this._feedback.set('No se pudo eliminar la selección. Comprueba el aviso mostrado.');
    } finally {
      this._mutationPending.set(false);
    }
  }

  protected savePrices(): void {
    const entry = this._entry();
    if (!entry) return;
    try {
      const paidCents = parseEuroInput(this._paid());
      const valueCents = parseEuroInput(this._value());
      let valuedAt: string | null = null;
      if (valueCents !== null)
        valuedAt = valueCents === entry.valueCents ? entry.valuedAt : new Date().toISOString();
      if (this.store.updateEntry(entry.speciesId, { paidCents, valueCents, valuedAt }))
        this._feedback.set('Importes guardados.');
    } catch (error) {
      this._feedback.set(error instanceof Error ? error.message : 'Revisa los importes.');
    }
  }
}
