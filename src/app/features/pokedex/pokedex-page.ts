import { Component, computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import {
  CatalogFilters,
  DEFAULT_FILTERS,
  formatEuros,
  preferredCard,
  queryCatalog,
  REGIONS,
} from '../../core/catalog-query';
import { Card, ILLUSTRATION_LABELS, PokemonSpecies } from '../../core/collection';
import { CollectionStore } from '../../core/collection-store';
import { CardArt } from '../../shared/card-art';
import { Icon } from '../../shared/icon';
import { nationalNumber } from '../../core/pokemon-forms';

@Injectable({ providedIn: 'root' })
export class PokedexViewState {
  public readonly _filters = signal<CatalogFilters>(DEFAULT_FILTERS);
  public readonly _page = signal(1);
}

@Component({
  selector: 'app-pokedex-page',
  imports: [FormsModule, RouterLink, CardArt, Icon],
  templateUrl: './pokedex-page.html',
  styleUrl: './pokedex-page.scss',
})
export class PokedexPage {
  protected readonly store = inject(CollectionStore);
  protected readonly view = inject(PokedexViewState);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly isWishlist = this.route.snapshot.data['view'] === 'wishlist';
  protected readonly regions = REGIONS;
  protected readonly illustrationLabels = ILLUSTRATION_LABELS;
  protected readonly euros = formatEuros;
  protected readonly nationalNumber = nationalNumber;
  protected readonly pageSize = 24;
  protected readonly _advanced = signal(false);
  protected readonly _results = computed(() =>
    queryCatalog(this.store._allSpecies(), this.store._catalogCards(), this.store._entries(), {
      ...this.view._filters(),
      ...(this.isWishlist ? { status: 'wanted' as const } : {}),
    }),
  );
  protected readonly _pages = computed(() =>
    Math.max(1, Math.ceil(this._results().length / this.pageSize)),
  );
  protected readonly _currentPage = computed(() =>
    Math.min(this.view._page(), this._pages()),
  );
  protected readonly _visible = computed(() =>
    this._results().slice(
      (this._currentPage() - 1) * this.pageSize,
      this._currentPage() * this.pageSize,
    ),
  );
  protected readonly _pageItems = computed<(number | 'ellipsis-left' | 'ellipsis-right')[]>(() => {
    const total = this._pages();
    const current = this._currentPage();
    if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);

    const items: (number | 'ellipsis-left' | 'ellipsis-right')[] = [1];
    if (current > 4) items.push('ellipsis-left');
    const start = Math.max(2, current - 2);
    const end = Math.min(total - 1, current + 2);
    for (let page = start; page <= end; page += 1) items.push(page);
    if (current < total - 3) items.push('ellipsis-right');
    items.push(total);
    return items;
  });
  protected readonly _languages = computed(() =>
    [
      ...new Set(
        [...this.store._catalogCards(), ...this.store._entries().map((entry) => entry.card)].map(
          (card) => card.language,
        ),
      ),
    ].sort((first, second) => first.localeCompare(second, 'es')),
  );
  protected readonly _sets = computed(() =>
    [
      ...new Set(
        [...this.store._catalogCards(), ...this.store._entries().map((entry) => entry.card)].map(
          (card) => card.set,
        ),
      ),
    ].sort((first, second) => first.localeCompare(second, 'es')),
  );
  protected readonly _previews = computed(() =>
    new Map(
      this.store._allSpecies().map((pokemon) => [
        pokemon.id,
        preferredCard(
          this.store._catalogCards().filter((card) => card.speciesId === pokemon.id),
          this.store.entry(pokemon.id),
        ),
      ]),
    ),
  );
  protected readonly _activeFilterCount = computed(() => {
    const filters = this.view._filters();
    return [
      !!filters.query,
      !!filters.generation,
      filters.status !== 'all' && !this.isWishlist,
      !!filters.illustration,
      !!filters.language,
      !!filters.set,
      filters.availableOnly,
      filters.formType !== 'all',
    ].filter(Boolean).length;
  });

  public constructor() {
    this.applyQueryParams(this.route.snapshot.queryParamMap);
    effect(() => {
      const params = this.queryParams();
      untracked(() => this.applyQueryParams(params));
    });
    effect(() => {
      const normalizedPage = this._currentPage();
      if (this.view._page() !== normalizedPage) this.view._page.set(normalizedPage);
    });
  }

  protected preview(pokemon: PokemonSpecies): Card | null {
    return this._previews().get(pokemon.id) ?? null;
  }

  protected detailQueryParams(pokemon: PokemonSpecies): Record<string, string | null> {
    void pokemon;
    const filters = this.view._filters();
    return {
      from: this.isWishlist ? 'deseos' : null,
      q: filters.query || null,
      generation: filters.generation ? String(filters.generation) : null,
      status: this.isWishlist
        ? null
        : filters.status === 'all'
          ? null
          : filters.status,
      illustration: filters.illustration || null,
      language: filters.language || null,
      set: filters.set || null,
      available: filters.availableOnly ? '1' : null,
      sort: filters.sort === 'number' ? null : filters.sort,
      form: filters.formType === 'all' ? null : filters.formType,
      advanced: this._advanced() ? '1' : null,
      page: this.view._page() === 1 ? null : String(this.view._page()),
    };
  }

  protected setFilter<Key extends keyof CatalogFilters>(
    key: Key,
    value: CatalogFilters[Key],
  ): void {
    this.view._filters.update((filters) => ({ ...filters, [key]: value }));
    this.view._page.set(1);
    void this.syncUrl(true);
  }

  protected hasStatusFilter(status: 'wanted' | 'owned'): boolean {
    const current = this.view._filters().status;
    return current === status || current === 'selected';
  }

  protected setStatusCheckbox(status: 'wanted' | 'owned', checked: boolean): void {
    const wanted = status === 'wanted' ? checked : this.hasStatusFilter('wanted');
    const owned = status === 'owned' ? checked : this.hasStatusFilter('owned');
    let next: CatalogFilters['status'] = 'all';
    if (wanted && owned) next = 'selected';
    else if (wanted) next = 'wanted';
    else if (owned) next = 'owned';
    this.setFilter('status', next);
  }

  protected resetFilters(): void {
    this.view._filters.set(DEFAULT_FILTERS);
    this.view._page.set(1);
    void this.syncUrl(true);
  }

  protected toggleAdvanced(): void {
    this._advanced.update((value) => !value);
    void this.syncUrl(true);
  }

  protected changePage(page: number): void {
    const next = Math.min(this._pages(), Math.max(1, page));
    if (next === this._currentPage()) return;
    this.view._page.set(next);
    void this.syncUrl(false);
    document.getElementById('catalog-heading')?.scrollIntoView({ block: 'start' });
  }

  private applyQueryParams(params: ParamMap): void {
    const filters = { ...DEFAULT_FILTERS };
    const integer = (key: string, fallback = 0): number => {
      const value = Number(params.get(key));
      return Number.isInteger(value) ? value : fallback;
    };

    filters.query = params.get('q') ?? '';
    filters.generation = Math.min(20, Math.max(0, integer('generation')));
    const status = params.get('status');
    if (status === 'all' || status === 'owned' || status === 'wanted' || status === 'selected' || status === 'missing') {
      filters.status = status;
    }
    filters.illustration = params.get('illustration') ?? '';
    filters.language = params.get('language') ?? '';
    filters.set = params.get('set') ?? '';
    filters.availableOnly = params.get('available') === '1';
    const sort = params.get('sort');
    if (sort === 'number' || sort === 'name' || sort === 'art') filters.sort = sort;
    const formType = params.get('form');
    if (formType === 'all' || formType === 'default' || formType === 'regional' || formType === 'mega' || formType === 'other') {
      filters.formType = formType;
    }
    if (this.isWishlist) filters.status = 'wanted';

    this.view._filters.set(filters);
    this.view._page.set(Math.max(1, integer('page', 1)));
    this._advanced.set(params.get('advanced') === '1');
  }

  private async syncUrl(replaceUrl: boolean): Promise<void> {
    const filters = this.view._filters();
    const queryParams: Record<string, string | number | null> = {
      q: filters.query || null,
      generation: filters.generation ? String(filters.generation) : null,
      status: this.isWishlist ? null : filters.status === 'all' ? null : filters.status,
      illustration: filters.illustration || null,
      language: filters.language || null,
      set: filters.set || null,
      available: filters.availableOnly ? '1' : null,
      sort: filters.sort === 'number' ? null : filters.sort,
      form: filters.formType === 'all' ? null : filters.formType,
      advanced: this._advanced() ? '1' : null,
      page: this.view._page() === 1 ? null : this.view._page(),
    };
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      replaceUrl,
    });
  }
}
