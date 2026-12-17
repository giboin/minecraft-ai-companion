import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/script_edits.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/option_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_card.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noBlock = '';

class ScriptGoalCard extends ConsumerWidget {
  const ScriptGoalCard({
    required this.goal,
    required this.marks,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final ScriptGoal goal;
  final IList<String> marks;
  final String? agentName;
  final ValueChanged<ScriptGoal> onChanged;

  String _text(ScriptGoalField field) => scriptGoalText(goal, field);

  void _set(ScriptGoalField field, String text) =>
      onChanged(withScriptGoalText(goal, field, text));

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final names = ref.watch(patternNamesProvider(agentName)).value ?? .empty;
    final kind = scriptGoalKindOf(goal);
    final countField = DocumentTextField(
      value: _text(.count),
      label: l10n.scriptCount,
      onChanged: (text) => _set(.count, text),
    );

    return StepCard(
      title: l10n.scriptGoalTitle,
      children: [
        Align(
          alignment: .centerLeft,
          child: SegmentedButton<ScriptGoalKind>(
            showSelectedIcon: false,
            segments: [
              ButtonSegment(value: .item, label: Text(l10n.scriptGoalItem)),
              ButtonSegment(value: .block, label: Text(l10n.scriptGoalBlock)),
              ButtonSegment(
                value: .creatures,
                label: Text(l10n.scriptGoalCreatures),
              ),
            ],
            selected: {kind},
            onSelectionChanged: (selection) {
              final picked = selection.firstOrNull;
              if (picked != null && picked != kind) {
                onChanged(newScriptGoal(picked));
              }
            },
          ),
        ),
        ...switch (kind) {
          .item => [
            countField,
            NameField(
              label: l10n.scriptItem,
              value: _text(.item),
              names: names,
              kind: .item,
              parameters: const IList.empty(),
              agentName: agentName,
              onChanged: (item) => _set(.item, item),
            ),
          ],
          .block => [
            OptionField(
              label: l10n.scriptMark,
              value: _text(.block),
              options: marks,
              onChanged: (mark) => _set(.block, mark),
            ),
            _ExpectedBlocks(
              goal: goal,
              agentName: agentName,
              onChanged: onChanged,
            ),
          ],
          .creatures => [
            countField,
            DocumentTextField(
              value: _text(.creatures),
              label: l10n.scriptCreature,
              onChanged: (text) => _set(.creatures, text),
            ),
            DocumentTextField(
              value: _text(.within),
              label: l10n.scriptWithin,
              onChanged: (text) => _set(.within, text),
            ),
            OptionField(
              label: l10n.scriptMark,
              value: _text(.near),
              options: marks,
              onChanged: (mark) => _set(.near, mark),
            ),
          ],
        },
      ].lock,
    );
  }
}

class _ExpectedBlocks extends ConsumerWidget {
  const _ExpectedBlocks({
    required this.goal,
    required this.agentName,
    required this.onChanged,
  });

  final ScriptGoal goal;
  final String? agentName;
  final ValueChanged<ScriptGoal> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final names = ref.watch(patternNamesProvider(agentName)).value ?? .empty;
    final blocks = expectedBlocksOf(goal);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Wrap(
          spacing: theme.spacing.s2,
          children: [
            for (final block in blocks)
              InputChip(
                label: Text(block, style: theme.textStyles.data()),
                deleteButtonTooltipMessage: l10n.editorRemove(block),
                onDeleted: () =>
                    onChanged(withExpectedBlocks(goal, blocks.remove(block))),
              ),
          ],
        ),
        NameField(
          label: l10n.scriptBlocks,
          value: _noBlock,
          names: names,
          kind: .block,
          parameters: const IList.empty(),
          agentName: agentName,
          onChanged: (block) =>
              onChanged(withExpectedBlocks(goal, blocks.add(block))),
        ),
      ],
    );
  }
}
