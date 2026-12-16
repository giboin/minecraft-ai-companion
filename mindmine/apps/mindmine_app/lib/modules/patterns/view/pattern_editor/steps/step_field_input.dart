import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';

const _noChoice = '';

class StepFieldInput extends StatelessWidget {
  const StepFieldInput({
    required this.field,
    required this.step,
    required this.onChanged,
    super.key,
  });

  final StepFieldShape field;
  final StepDocument step;
  final ValueChanged<StepDocument> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final value = fieldText(step, field.name);

    return switch (field.kind) {
      .choice => DropdownButtonFormField<String>(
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
      .flag => SwitchListTile(
        title: Text(field.name),
        value: value == 'true',
        onChanged: (isOn) => onChanged(withFieldText(step, field, '$isOn')),
      ),
      .other => InputDecorator(
        decoration: InputDecoration(
          labelText: field.name,
          helperText: l10n.editorOtherField,
        ),
        child: Text(value, maxLines: 1, overflow: .ellipsis),
      ),
      .text || .integer || .number => DocumentTextField(
        value: value,
        label: field.name,
        onChanged: (text) => onChanged(withFieldText(step, field, text)),
      ),
    };
  }
}
