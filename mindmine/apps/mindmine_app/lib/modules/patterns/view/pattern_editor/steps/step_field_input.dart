import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_field.dart';

const _noChoice = '';

class StepFieldInput extends ConsumerWidget {
  const StepFieldInput({
    required this.field,
    required this.step,
    required this.parameters,
    required this.agentName,
    required this.onChanged,
    super.key,
  });

  final StepFieldShape field;
  final StepDocument step;
  final IList<ParameterNameOption> parameters;
  final String? agentName;
  final ValueChanged<StepDocument> onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final value = fieldText(step, field.name);
    final names = ref.watch(patternNamesProvider(agentName)).value ?? .empty;

    return switch ((field.kind, names.fields[field.name])) {
      (.text, final kind?) => NameField(
        label: field.name,
        value: value,
        names: names,
        kind: kind,
        parameters: parameters,
        agentName: agentName,
        onChanged: (name) => onChanged(withFieldText(step, field, name)),
      ),
      (.choice, _) => DropdownButtonFormField<String>(
        isExpanded: true,
        initialValue: field.choices.contains(value) ? value : null,
        decoration: InputDecoration(labelText: field.name),
        items: [
          if (field.isNullable) DropdownMenuItem(child: Text(l10n.editorNone)),
          for (final choice in field.choices)
            DropdownMenuItem(value: choice, child: Text(choice)),
        ],
        onChanged: (choice) =>
            onChanged(withFieldText(step, field, choice ?? _noChoice)),
      ),
      (.flag, _) => Material(
        type: .transparency,
        child: SwitchListTile(
          title: Text(field.name),
          value: value == 'true',
          onChanged: (isOn) => onChanged(withFieldText(step, field, '$isOn')),
        ),
      ),
      (.other, _) => InputDecorator(
        decoration: InputDecoration(
          labelText: field.name,
          helperText: l10n.editorOtherField,
        ),
        child: Text(value, maxLines: 1, overflow: .ellipsis),
      ),
      (.text || .integer || .number, _) => DocumentTextField(
        value: value,
        label: field.name,
        onChanged: (text) => onChanged(withFieldText(step, field, text)),
      ),
    };
  }
}
