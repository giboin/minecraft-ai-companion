import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_step.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_chip.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/structure_step_preview.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _listWidth = 520.0;
const _structureStep = 'structure';
const _structureField = 'name';

class PatternStepsList extends ConsumerWidget {
  const PatternStepsList({
    required this.entry,
    required this.onStructureOpened,
    super.key,
  });

  final PatternEntry entry;
  final void Function(String name, PatternDocument document) onStructureOpened;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final shownDocument = ref.watch(patternDocumentProvider(entry)).value;

    return SizedBox(
      width: MediaQuery.textScalerOf(context).scale(_listWidth),
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s2_5,
        children: [
          Text(l10n.patternStepsTitle, style: theme.textStyles.subtitle()),
          GlassPanel(
            child: Column(
              crossAxisAlignment: .stretch,
              spacing: theme.spacing.s2,
              children: [
                for (final (index, step) in entry.steps.indexed)
                  switch ((step.type, shownDocument, _structureName(step))) {
                    (_structureStep, final document?, final name?)
                        when structureNames(document).contains(name) =>
                      Row(
                        crossAxisAlignment: .start,
                        spacing: theme.spacing.s3,
                        children: [
                          _StepNumber(index: index),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: .stretch,
                              spacing: theme.spacing.s2,
                              children: [
                                _StepText(step: step),
                                StructureStepPreview(
                                  name: name,
                                  documentText: documentText(document),
                                  zones: boxesOf(structureOf(document, name))
                                      .length,
                                  agentName: entry.agentName,
                                  onOpened: () =>
                                      onStructureOpened(name, document),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    _ => _StepLine(index: index, step: step),
                  },
              ],
            ),
          ),
        ],
      ),
    );
  }
}

String? _structureName(PatternStep step) => step.fields
    .where((field) => field.name == _structureField)
    .map((field) => field.value)
    .firstOrNull;

class _StepNumber extends StatelessWidget {
  const _StepNumber({required this.index});

  final int index;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Text(
      '${index + 1}',
      style: theme.textStyles.hint(color: theme.colors.mutedForeground),
    );
  }
}

class _StepLine extends StatelessWidget {
  const _StepLine({required this.index, required this.step});

  final int index;
  final PatternStep step;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Row(
      spacing: theme.spacing.s3,
      children: [
        _StepNumber(index: index),
        Expanded(child: _StepText(step: step)),
      ],
    );
  }
}

class _StepText extends StatelessWidget {
  const _StepText({required this.step});

  final PatternStep step;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return Row(
      spacing: theme.spacing.s3,
      children: [
        Expanded(
          child: Text.rich(
            TextSpan(
              children: [
                TextSpan(text: step.type, style: theme.textStyles.data()),
                for (final field in step.fields)
                  TextSpan(text: ' · ${field.name} ${field.value}'),
              ],
            ),
            style: theme.textStyles.hint(),
          ),
        ),
        if (step.isOptional)
          PatternChip(
            label: l10n.patternStepOptional,
            foreground: theme.colors.warning,
            background: theme.colors.transparent,
            border: theme.colors.warning,
          ),
      ],
    );
  }
}
