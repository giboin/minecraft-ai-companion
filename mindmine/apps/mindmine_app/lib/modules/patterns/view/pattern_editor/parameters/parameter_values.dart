import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/parameters/choice_values.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/parameters/flag_default_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _numberWidth = 112.0;

class ParameterValues extends StatelessWidget {
  const ParameterValues({
    required this.name,
    required this.parameter,
    required this.problems,
    required this.onChanged,
    super.key,
  });

  final String name;
  final ParameterDocument parameter;
  final IList<PatternProblem> problems;
  final ValueChanged<ParameterDocument> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final width = MediaQuery.textScalerOf(context).scale(_numberWidth);

    return switch (parameterKindOf(parameter)) {
      .number => Wrap(
        spacing: theme.spacing.s2,
        runSpacing: theme.spacing.s2,
        children: [
          for (final (key, label) in [
            (defaultKey, l10n.parameterDefault),
            (minimumKey, l10n.parameterMinimum),
            (maximumKey, l10n.parameterMaximum),
          ])
            SizedBox(
              width: width,
              child: DocumentTextField(
                value: parameterText(parameter, key),
                label: label,
                isWrong: problemsUnder(
                  problems,
                  parameterPath(name, key),
                ).isNotEmpty,
                onChanged: (text) =>
                    onChanged(withParameterText(parameter, key, text)),
              ),
            ),
        ],
      ),
      .choice => ChoiceValues(parameter: parameter, onChanged: onChanged),
      .flag => FlagDefaultField(
        value: switch (parameter[defaultKey]) {
          final bool value => value,
          _ => null,
        },
        onChanged: (value) => onChanged(withDefault(parameter, value)),
      ),
    };
  }
}
