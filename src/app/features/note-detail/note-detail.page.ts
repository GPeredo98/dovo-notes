import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ArrowDown, ArrowLeft, ChevronLeft, ChevronRight, LucideAngularModule, Pin, Search, Settings2, Trash2, X } from 'lucide-angular';
import { NotesFacade } from '../../application/notes.facade';
import { ChecklistEditorService } from '../../application/services/checklist-editor.service';
import { CodeBlockEditorService } from '../../application/services/code-block-editor.service';
import { DividerEditorService } from '../../application/services/divider-editor.service';
import { TableEditorService } from '../../application/services/table-editor.service';
import { MAX_NOTE_CONTENT_LENGTH } from '../../core/models/note.defaults';
import { NoteColor } from '../../core/models/note.model';
import { cardClassForColor, NOTE_COLOR_SWATCHES } from '../../shared/constants/note-colors';
import { debounce } from '../../shared/utils/debounce.util';
import { FormattingToolbarComponent } from '../../shared/ui/formatting-toolbar/formatting-toolbar.component';
import { GadgetsToolbarComponent } from '../../shared/ui/gadgets-toolbar/gadgets-toolbar.component';
import { RecentTabsComponent } from '../../shared/ui/recent-tabs/recent-tabs.component';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { findNoteMatches } from './note-search';

@Component({
  selector: 'qn-note-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LucideAngularModule, RouterLink, FormattingToolbarComponent, GadgetsToolbarComponent, RecentTabsComponent],
  templateUrl: './note-detail.page.html'
})
export class NoteDetailPage {
  private readonly facade = inject(NotesFacade);
  private readonly router = inject(Router);
  private readonly tableEditor = inject(TableEditorService);
  private readonly checklistEditor = inject(ChecklistEditorService);
  private readonly dividerEditor = inject(DividerEditorService);
  private readonly codeBlockEditor = inject(CodeBlockEditorService);
  private readonly toastService = inject(ToastService);
  private lastContentLimitToastAt = 0;

  readonly id = input.required<string>();

  protected readonly note = computed(() => this.facade.notes().find((n) => n.id === this.id()));
  protected readonly recentNotes = this.facade.recentNotes;
  protected readonly colorSwatches = NOTE_COLOR_SWATCHES;
  protected readonly cardClass = computed(() => cardClassForColor(this.note()?.color ?? 'default'));
  protected readonly showColorPanel = signal(false);
  protected readonly autoRenameId = signal<string | null>(null);
  protected readonly backIcon = ArrowLeft;
  protected readonly pinIcon = Pin;
  protected readonly trashIcon = Trash2;
  protected readonly settingsIcon = Settings2;
  protected readonly searchIcon = Search;
  protected readonly closeIcon = X;
  protected readonly previousIcon = ChevronLeft;
  protected readonly nextIcon = ChevronRight;
  protected readonly downIcon = ArrowDown;
  protected readonly searchOpen = signal(false);
  protected readonly searchQuery = signal('');
  protected readonly matchCount = signal(0);
  protected readonly currentMatch = signal(-1);
  protected readonly canScrollDown = signal(false);
  protected readonly searchSupported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

  private readonly editor = viewChild<ElementRef<HTMLDivElement>>('editor');
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private matches: Range[] = [];

  private readonly saveContent = debounce((id: string, html: string) => this.facade.updateContent(id, html), 300);
  private detachTableEditor: (() => void) | null = null;
  private detachChecklistEditor: (() => void) | null = null;
  private detachDividerEditor: (() => void) | null = null;
  private detachCodeBlockEditor: (() => void) | null = null;

  constructor() {
    effect(() => {
      const editorEl = this.editor();
      if (!editorEl || this.detachTableEditor) {
        return;
      }
      this.detachTableEditor = this.tableEditor.attach(editorEl.nativeElement);
      this.detachChecklistEditor = this.checklistEditor.attach(editorEl.nativeElement);
      this.detachDividerEditor = this.dividerEditor.attach(editorEl.nativeElement);
      this.detachCodeBlockEditor = this.codeBlockEditor.attach(editorEl.nativeElement);
    });
    effect((onCleanup) => {
      const editor = this.editor()?.nativeElement;
      if (!editor) {
        return;
      }
      const update = () => {
        this.updateScrollState();
        if (this.searchOpen()) {
          this.refreshMatches(false);
        }
      };
      const mutationObserver = new MutationObserver(update);
      mutationObserver.observe(editor, { childList: true, characterData: true, subtree: true });
      const resizeObserver = new ResizeObserver(() => this.updateScrollState());
      resizeObserver.observe(editor);
      editor.addEventListener('load', update, true);
      const frame = requestAnimationFrame(update);
      onCleanup(() => {
        mutationObserver.disconnect();
        resizeObserver.disconnect();
        editor.removeEventListener('load', update, true);
        cancelAnimationFrame(frame);
      });
    });
    effect(() => {
      this.searchInput()?.nativeElement.focus();
    });
    effect(() => {
      this.id();
      untracked(() => this.closeSearch());
    });
    inject(DestroyRef).onDestroy(() => {
      this.detachTableEditor?.();
      this.detachChecklistEditor?.();
      this.detachDividerEditor?.();
      this.detachCodeBlockEditor?.();
      this.clearHighlights();
    });

    effect(() => {
      const id = this.id();
      if (this.facade.loading()) {
        return;
      }
      untracked(() => {
        if (!this.facade.noteById(id)) {
          this.router.navigate(['/']);
          return;
        }
        this.facade.openNote(id);
        void this.facade.refreshNote(id);
        if (this.facade.newNoteId() === id) {
          this.autoRenameId.set(id);
          this.facade.clearNewNoteId();
        }
      });
    });

    effect(() => {
      const id = this.id();
      const editorEl = this.editor();
      const note = this.facade.noteById(id);
      if (!editorEl || editorEl.nativeElement.contains(document.activeElement)) {
        return;
      }
      editorEl.nativeElement.innerHTML = note?.contentHtml ?? '';
    });
  }

  protected openSearch(): void {
    this.searchOpen.set(true);
  }

  protected closeSearch(): void {
    this.searchOpen.set(false);
    this.searchQuery.set('');
    this.matches = [];
    this.matchCount.set(0);
    this.currentMatch.set(-1);
    this.clearHighlights();
  }

  protected onSearchInput(event: Event): void {
    this.searchQuery.set((event.target as HTMLInputElement).value);
    this.refreshMatches(true);
  }

  protected navigateMatch(direction: number): void {
    const index = this.currentMatch() + direction;
    if (index < 0 || index >= this.matches.length) {
      return;
    }
    this.currentMatch.set(index);
    this.paintHighlights();
    this.scrollToMatch();
  }

  protected updateScrollState(): void {
    const editor = this.editor()?.nativeElement;
    this.canScrollDown.set(!!editor && editor.scrollHeight - editor.clientHeight - editor.scrollTop > 1);
  }

  protected scrollToBottom(): void {
    const editor = this.editor()?.nativeElement;
    editor?.scrollTo({ top: editor.scrollHeight, behavior: 'smooth' });
  }

  private refreshMatches(scroll: boolean): void {
    const editor = this.editor()?.nativeElement;
    this.matches = editor && this.searchSupported ? findNoteMatches(editor, this.searchQuery()) : [];
    this.matchCount.set(this.matches.length);
    this.currentMatch.set(this.matches.length ? Math.min(Math.max(this.currentMatch(), 0), this.matches.length - 1) : -1);
    this.paintHighlights();
    if (scroll && this.matches.length) {
      this.scrollToMatch();
    }
  }

  private paintHighlights(): void {
    if (!this.searchSupported) {
      return;
    }
    CSS.highlights.set('qn-note-search', new Highlight(...this.matches));
    const active = this.matches[this.currentMatch()];
    CSS.highlights.set('qn-note-search-active', new Highlight(...(active ? [active] : [])));
  }

  private clearHighlights(): void {
    if (this.searchSupported) {
      CSS.highlights.delete('qn-note-search');
      CSS.highlights.delete('qn-note-search-active');
    }
  }

  private scrollToMatch(): void {
    const editor = this.editor()?.nativeElement;
    const match = this.matches[this.currentMatch()];
    if (!editor || !match) {
      return;
    }
    const rect = match.getBoundingClientRect();
    const editorRect = editor.getBoundingClientRect();
    editor.scrollBy({ top: rect.top - editorRect.top - editor.clientHeight / 2 + rect.height / 2, behavior: 'smooth' });
  }

  protected onContentInput(): void {
    const editorEl = this.editor()?.nativeElement;
    if (!editorEl) {
      return;
    }
    const value = this.tableEditor.getPersistableHtml(editorEl);
    this.saveContent(this.id(), value);
  }

  protected onEditorBeforeInput(event: InputEvent): void {
    if (event.inputType.startsWith('delete') || event.inputType.startsWith('history')) {
      return;
    }

    const editorEl = this.editor()?.nativeElement;
    if (!editorEl) {
      return;
    }
    const currentLength = this.tableEditor.getPersistableHtml(editorEl).length;
    const incomingLength = this.getIncomingInputLength(event);

    if (currentLength + incomingLength > MAX_NOTE_CONTENT_LENGTH) {
      event.preventDefault();
      this.notifyContentLimitReached();
    }
  }

  private getIncomingInputLength(event: InputEvent): number {
    if (event.inputType === 'insertFromPaste' || event.inputType === 'insertFromDrop') {
      const html = event.dataTransfer?.getData('text/html');
      const text = event.dataTransfer?.getData('text/plain');
      return (html || text || '').length;
    }
    return event.data?.length ?? 0;
  }

  private notifyContentLimitReached(): void {
    const now = Date.now();
    if (now - this.lastContentLimitToastAt < 2000) {
      return;
    }
    this.lastContentLimitToastAt = now;
    this.toastService.show(`You reach the limite of ${MAX_NOTE_CONTENT_LENGTH} characters on the free plan`);
  }

  protected selectColor(color: NoteColor): void {
    this.facade.updateColor(this.id(), color);
  }

  protected onRenameNote(event: { id: string; title: string }): void {
    this.facade.updateTitle(event.id, event.title);
  }

  protected toggleColorPanel(): void {
    this.showColorPanel.update((value) => !value);
  }

  protected togglePinned(): void {
    this.facade.togglePinned(this.id());
  }

  protected deleteNote(): void {
    this.facade.deleteNote(this.id());
    this.router.navigate(['/']);
  }

  protected openRecentNote(id: string): void {
    this.router.navigate(['/note', id]);
  }

  protected closeRecentTab(id: string): void {
    const wasActiveTab = id === this.id();
    this.facade.removeFromRecent(id);
    if (wasActiveTab) {
      const next = this.recentNotes()[0];
      this.router.navigate(next ? ['/note', next.id] : ['/']);
    }
  }
}
