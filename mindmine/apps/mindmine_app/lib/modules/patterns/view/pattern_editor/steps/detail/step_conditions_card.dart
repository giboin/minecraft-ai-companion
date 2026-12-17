import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_edits.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_card.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _noItem = '';

class StepConditionsCard extends ConsumerWidget {
  const StepConditionsCard({
    required this.step,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final StepDocument step;
  final String? agentName;
  final ValueChanged<StepDocument> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final carried = ifCarriedOf(step);
    final names = ref.watch(patternNamesProvider(agentName)).value ?? .empty;

    return StepCard(
      title: l10n.stepConditionsTitle,
      children: [
        // ignore: mindmine_lints/avoid_comments, a workaround
        // A list tile needs a Material above it, and the glass panel has none.
        Material(
          type: .transparency,
          child: Column(
            children: [
              SwitchListTile(
                contentPadding: .zero,
                title: Text(l10n.patternStepOptional),
                value: isOptionalStep(step),
                onChanged: (isOptional) =>
                    onChanged(withOptional(step, isOptional: isOptional)),
              ),
              SwitchListTile(
                contentPadding: .zero,
                title: Text(l10n.stepIfCarried),
                value: carried != null,
                onChanged: (isOn) =>
                    onChanged(withIfCarried(step, isOn ? _noItem : null)),
              ),
            ],
          ),
        ),
        if (carried != null)
          Padding(
            padding: .only(left: theme.spacing.s4),
            child: NameField(
              label: l10n.stepCarriedItem,
              value: carried,
              names: names,
              kind: .item,
              parameters: const IList.empty(),
              agentName: agentName,
              onChanged: (item) => onChanged(withIfCarried(step, item)),
            ),
          ),
      ].lock,
    );
  }
}
