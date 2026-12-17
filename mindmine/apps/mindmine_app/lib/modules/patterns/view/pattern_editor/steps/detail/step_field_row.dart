import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_links.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/called_pattern_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/enchantments_input.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/linkable_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/step_field_input.dart';

const _unlinked = '';

class StepFieldRow extends StatelessWidget {
  const StepFieldRow({
    required this.field,
    required this.step,
    required this.document,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final StepFieldShape field;
  final StepDocument step;
  final PatternDocument document;
  final String? agentName;
  final ValueChanged<StepDocument> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final use = fieldUseOf(step, field);

    return LinkableField(
      label: field.name,
      linked: parameterLinkOf(step[field.name]),
      links: switch ((use, field.kind)) {
        (.value, .flag || .integer || .number || .text || .choice) =>
          fieldLinks(document, field),
        (.value, .other) ||
        (.calledPattern || .enchantments || .zones, _) => null,
      },
      onLinked: (parameter) =>
          onChanged(withParameterLink(step, field, parameter)),
      onUnlinked: () => onChanged(withFieldText(step, field, _unlinked)),
      input: switch (use) {
        .calledPattern => CalledPatternField(
          value: calledPatternOf(step),
          caller: patternNameOf(document),
          agentName: agentName,
          onChanged: (name) => onChanged(withCalledPattern(step, name)),
        ),
        .enchantments => EnchantmentsInput(
          label: field.name,
          item: enchantedItemOf(step),
          values: enchantmentsOf(step),
          agentName: agentName,
          onChanged: (values) => onChanged(withEnchantments(step, values)),
        ),
        .zones => InputDecorator(
          decoration: InputDecoration(
            labelText: field.name,
            helperText: l10n.editorOtherField,
          ),
          child: Text(l10n.stepBuildZones(zoneCountOf(step))),
        ),
        .value => StepFieldInput(
          field: field,
          step: step,
          parameters: choiceParameters(document),
          agentName: agentName,
          onChanged: onChanged,
        ),
      },
    );
  }
}
