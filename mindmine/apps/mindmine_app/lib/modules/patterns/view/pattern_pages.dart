import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/agent_patterns/agent_pattern_table.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/pattern_detail.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_editor.dart';
import 'package:mindmine/modules/patterns/view/pattern_list/pattern_list.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

sealed class _Page {
  const _Page();
}

class _ListPage extends _Page {
  const _ListPage();
}

class _DetailPage extends _Page {
  const _DetailPage(this.entry);

  final PatternEntry entry;
}

class _EditorPage extends _Page {
  const _EditorPage(this.entry);

  final PatternEntry entry;
}

class _StructurePage extends _Page {
  const _StructurePage(this.entry, this.name);

  final PatternEntry entry;
  final String name;
}

class PatternPages extends ConsumerStatefulWidget {
  const PatternPages({
    required this.agentName,
    required this.agentNames,
    super.key,
  });

  final String? agentName;
  final IList<String> agentNames;

  @override
  ConsumerState<PatternPages> createState() => _PatternPagesState();
}

class _PatternPagesState extends ConsumerState<PatternPages> {
  _Page _page = const _ListPage();

  void _open(_Page page) {
    final drafted = switch (_page) {
      _EditorPage(:final entry) || _StructurePage(:final entry) => entry,
      _ListPage() || _DetailPage() => null,
    };
    final keepsDraft = switch (page) {
      _EditorPage() || _StructurePage() => true,
      _ListPage() || _DetailPage() => false,
    };
    if (drafted != null && !keepsDraft) {
      ref.read(patternDraftsProvider.notifier).drop(drafted);
    }
    setState(() => _page = page);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final entries$ = ref.watch(patternsProvider);
    final entries = entries$.value;
    if (entries == null) {
      return Padding(
        padding: theme.edgeInsets.p8,
        child: Center(
          child: entries$.hasError
              ? Text(l10n.patternsLoadError, style: theme.textStyles.body())
              : const CircularProgressIndicator(),
        ),
      );
    }
    final agentName = widget.agentName;

    final back = switch (_page) {
      _ListPage() => null,
      _DetailPage() => (label: l10n.patternsTitle, page: const _ListPage()),
      _EditorPage(:final entry) => (
        label: entry.name,
        page: _DetailPage(entry),
      ),
      _StructurePage(:final entry) => (
        label: l10n.editorTitle(entry.name),
        page: _EditorPage(entry),
      ),
    };
    final page = switch (_page) {
      _ListPage() when agentName != null => AgentPatternTable(
        agentName: agentName,
        agentNames: widget.agentNames,
        entries: entries,
        onOpened: (entry) => _open(_DetailPage(entry)),
      ),
      _ListPage() => PatternList(
        agentNames: widget.agentNames,
        entries: entries,
        onOpened: (entry) => _open(_DetailPage(entry)),
      ),
      _DetailPage(:final entry) => PatternDetail(
        entry: entry,
        entries: entries,
        agentNames: widget.agentNames,
        onDeleted: () => _open(const _ListPage()),
        onEdit: () => _open(_EditorPage(entry)),
        onStructureOpened: (name, document) {
          ref.read(patternDraftsProvider.notifier).keep(entry, (
            document: document,
            agentName: entry.agentName,
          ));
          _open(_StructurePage(entry, name));
        },
      ),
      _EditorPage(:final entry) => PatternEditor(
        entry: entry,
        entries: entries,
        agentNames: widget.agentNames,
        onClosed: () => _open(const _ListPage()),
        onStructureOpened: (name) => _open(_StructurePage(entry, name)),
      ),
      _StructurePage(:final entry, :final name) => StructureEditor(
        entry: entry,
        name: name,
      ),
    };

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s4,
      children: [
        if (back != null)
          Align(
            alignment: .centerLeft,
            child: TextButton.icon(
              onPressed: () => _open(back.page),
              icon: const Icon(Icons.arrow_back),
              label: Text(back.label),
            ),
          ),
        page,
      ],
    );
  }
}
