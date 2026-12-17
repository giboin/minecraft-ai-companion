import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_parameter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ArgumentInput extends StatelessWidget {
  const ArgumentInput({
    required this.parameter,
    required this.value,
    required this.onChanged,
    super.key,
  });

  final PatternParameter parameter;
  final String value;
  final ValueChanged<Object?> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final (defaultText, options) = switch (parameter) {
      NumberParameter(:final defaultValue) => (
        defaultValue == null ? null : '$defaultValue',
        const <(String, String)>[],
      ),
      ChoiceParameter(:final defaultValue, :final choices) => (
        defaultValue,
        [for (final choice in choices) (choice, choice)],
      ),
      FlagParameter(:final defaultValue) => (
        switch (defaultValue) {
          true => l10n.flagYes,
          false => l10n.flagNo,
          null => null,
        },
        [(flagTrueText, l10n.flagYes), (flagFalseText, l10n.flagNo)],
      ),
    };
    final emptyLabel = defaultText == null
        ? l10n.stepValueToGive
        : l10n.stepDefaultValue(defaultText);
    final kind = parameter.kind;

    return switch (parameter) {
      NumberParameter(:final minimum, :final maximum) => DocumentTextField(
        value: value,
        label: '${parameter.name} ($minimum–$maximum)',
        helper: value.isEmpty ? emptyLabel : null,
        onChanged: (text) => onChanged(typedArgument(kind, text)),
      ),
      ChoiceParameter() || FlagParameter() => DropdownButtonFormField<String>(
        isExpanded: true,
        initialValue: options.any((option) => option.$1 == value)
            ? value
            : noValueText,
        decoration: InputDecoration(labelText: parameter.name),
        items: [
          DropdownMenuItem(
            value: noValueText,
            child: Text(emptyLabel, style: theme.textStyles.hint()),
          ),
          for (final (option, label) in options)
            DropdownMenuItem(
              value: option,
              child: Text(label, style: theme.textStyles.data()),
            ),
        ],
        onChanged: (option) =>
            onChanged(typedArgument(kind, option ?? noValueText)),
      ),
    };
  }
}
