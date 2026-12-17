import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_versions.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_links.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/argument_input.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/linkable_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_card.dart';

class StepArgumentsCard extends ConsumerWidget {
  const StepArgumentsCard({
    required this.step,
    required this.document,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final StepDocument step;
  final PatternDocument document;
  final String? agentName;
  final ValueChanged<StepDocument> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final name = calledPatternOf(step);
    final called = name == null
        ? null
        : patternInUse(
            ref.watch(patternsProvider).value ?? const .empty(),
            name: name,
            agentName: agentName,
          );
    if (called == null || called.parameters.isEmpty) {
      return const SizedBox.shrink();
    }
    final arguments = argumentsOf(step);

    return StepCard(
      title: l10n.stepArgumentsTitle(called.name),
      children: [
        for (final parameter in called.parameters)
          LinkableField(
            label: parameter.name,
            linked: parameterLinkOf(arguments[parameter.name]),
            links: argumentLinks(document, parameter),
            onLinked: (linked) => onChanged(
              withArgument(step, parameter.name, parameterLink(linked)),
            ),
            onUnlinked: () =>
                onChanged(withArgument(step, parameter.name, null)),
            input: ArgumentInput(
              parameter: parameter,
              value: valueText(arguments[parameter.name]),
              onChanged: (value) =>
                  onChanged(withArgument(step, parameter.name, value)),
            ),
          ),
      ].lock,
    );
  }
}
