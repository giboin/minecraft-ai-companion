import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_preview.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/parameters/parameter_chip.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/row_highlight.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ParameterRow extends StatelessWidget {
  const ParameterRow({
    required this.name,
    required this.parameter,
    required this.value,
    required this.error,
    required this.isHighlighted,
    required this.onChanged,
    required this.onHovered,
    super.key,
  });

  final String name;
  final ParameterDocument parameter;
  final String value;
  final String? error;
  final bool isHighlighted;
  final ValueChanged<String> onChanged;
  final ValueChanged<bool> onHovered;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final range = parameterRange(parameter);
    final choices = parameterChoices(parameter);

    return MouseRegion(
      onEnter: (_) => onHovered(true),
      onExit: (_) => onHovered(false),
      child: Focus(
        canRequestFocus: false,
        skipTraversal: true,
        onFocusChange: onHovered,
        child: Container(
          padding: theme.edgeInsets.p2,
          decoration: rowHighlight(
            theme,
            isFilled: isHighlighted,
            isOutlined: isHighlighted,
          ),
          child: switch ((range, choices.isNotEmpty)) {
            (final slider?, _) => _SliderParameter(
              name: name,
              range: slider,
              fallback: parameterText(parameter, defaultKey),
              value: (int.tryParse(value.trim()) ?? slider.minimum).clamp(
                slider.minimum,
                slider.maximum,
              ),
              error: error,
              onChanged: onChanged,
            ),
            (null, true) => DropdownButtonFormField<String>(
              initialValue: choices.contains(value)
                  ? value
                  : choices.firstOrNull,
              decoration: InputDecoration(
                labelText: name,
                errorText: error,
                errorMaxLines: 3,
              ),
              items: [
                for (final choice in choices)
                  DropdownMenuItem(value: choice, child: Text(choice)),
              ],
              onChanged: (choice) {
                if (choice != null) onChanged(choice);
              },
            ),
            (null, false) => DocumentTextField(
              value: value,
              label: name,
              error: error,
              onChanged: onChanged,
            ),
          },
        ),
      ),
    );
  }
}

class _SliderParameter extends StatelessWidget {
  const _SliderParameter({
    required this.name,
    required this.range,
    required this.fallback,
    required this.value,
    required this.error,
    required this.onChanged,
  });

  final String name;
  final ParameterRange range;
  final String fallback;
  final int value;
  final String? error;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final error = this.error;

    return Column(
      crossAxisAlignment: .stretch,
      children: [
        ExcludeSemantics(
          child: Row(
            mainAxisAlignment: .spaceBetween,
            spacing: theme.spacing.s2,
            children: [
              Flexible(child: ParameterChip(text: name)),
              Text(value.toString(), style: theme.textStyles.subtitle()),
            ],
          ),
        ),
        Slider(
          value: value.toDouble(),
          min: range.minimum.toDouble(),
          max: range.maximum.toDouble(),
          divisions: range.maximum - range.minimum,
          label: value.toString(),
          semanticFormatterCallback: (number) =>
              l10n.structureParameterValue(name, number.round()),
          onChanged: (number) => onChanged('${number.round()}'),
        ),
        Text(
          l10n.structureParameterBounds(range.minimum, fallback, range.maximum),
          style: theme.textStyles.caption(),
        ),
        if (error != null)
          Semantics(
            liveRegion: true,
            child: Text(
              error,
              style: theme.textStyles.caption(color: theme.colors.destructive),
            ),
          ),
      ],
    );
  }
}
