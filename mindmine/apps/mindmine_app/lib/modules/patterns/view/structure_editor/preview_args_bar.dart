import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _fieldWidth = 160.0;

class PreviewArgsBar extends StatelessWidget {
  const PreviewArgsBar({
    required this.parameters,
    required this.args,
    required this.problems,
    required this.onChanged,
    super.key,
  });

  final IMap<String, ParameterDocument> parameters;
  final IMap<String, String> args;
  final IList<PatternProblem> problems;
  final ValueChanged<IMap<String, String>> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final textScaler = MediaQuery.textScalerOf(context);
    if (parameters.isEmpty) return const SizedBox.shrink();

    return Wrap(
      spacing: theme.spacing.s3,
      runSpacing: theme.spacing.s2,
      crossAxisAlignment: .center,
      children: [
        Text(l10n.structurePreview, style: theme.textStyles.label()),
        for (final MapEntry(key: name, value: parameter) in parameters.entries)
          SizedBox(
            width: textScaler.scale(_fieldWidth),
            child: switch (parameterChoices(parameter)) {
              final choices when choices.isNotEmpty =>
                DropdownButtonFormField<String>(
                  initialValue: switch (args[name] ??
                      parameterText(parameter, defaultKey)) {
                    final value when choices.contains(value) => value,
                    _ => choices.firstOrNull,
                  },
                  decoration: InputDecoration(
                    labelText: name,
                    errorText: exactProblemText(problems, argPath(name)),
                    errorMaxLines: 3,
                  ),
                  items: [
                    for (final choice in choices)
                      DropdownMenuItem(value: choice, child: Text(choice)),
                  ],
                  onChanged: (choice) => onChanged(
                    choice == null ? args.remove(name) : args.add(name, choice),
                  ),
                ),
              _ => DocumentTextField(
                value: args[name] ?? parameterText(parameter, defaultKey),
                label: name,
                error: exactProblemText(problems, argPath(name)),
                onChanged: (text) => onChanged(
                  text.trim().isEmpty
                      ? args.remove(name)
                      : args.add(name, text.trim()),
                ),
              ),
            },
          ),
      ],
    );
  }
}
