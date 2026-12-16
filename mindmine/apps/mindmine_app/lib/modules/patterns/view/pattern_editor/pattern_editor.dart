import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_editor_body.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternEditor extends ConsumerWidget {
  const PatternEditor({
    required this.entry,
    required this.entries,
    required this.agentNames,
    required this.onClosed,
    required this.onStructureOpened,
    super.key,
  });

  final PatternEntry entry;
  final IList<PatternEntry> entries;
  final IList<String> agentNames;
  final VoidCallback onClosed;
  final ValueChanged<String> onStructureOpened;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final document$ = ref.watch(patternDocumentProvider(entry));
    final shapes$ = ref.watch(stepShapesProvider);

    return switch ((document$, shapes$)) {
      (AsyncData(value: final document?), AsyncData(value: final shapes)) =>
        PatternEditorBody(
          entry: entry,
          entries: entries,
          agentNames: agentNames,
          document: document,
          shapes: shapes,
          onSaved: onClosed,
          onStructureOpened: onStructureOpened,
        ),
      (AsyncLoading(), _) ||
      (_, AsyncLoading()) => const Center(child: CircularProgressIndicator()),
      _ => Text(l10n.patternNoAnswer, style: theme.textStyles.body()),
    };
  }
}
