import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _shortFieldWidth = 96.0;

class ParameterEditor extends StatelessWidget {
  const ParameterEditor({
    required this.parameters,
    required this.problems,
    required this.onChanged,
    super.key,
  });

  final IMap<String, ParameterDocument> parameters;
  final IList<PatternProblem> problems;
  final ValueChanged<IMap<String, ParameterDocument>> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final shortWidth = MediaQuery.textScalerOf(context).scale(_shortFieldWidth);

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s3,
      children: [
        Text(l10n.patternParametersTitle, style: theme.textStyles.subtitle()),
        for (final MapEntry(key: name, value: parameter) in parameters.entries)
          GlassPanel(
            padding: theme.edgeInsets.p3,
            child: Column(
              crossAxisAlignment: .stretch,
              spacing: theme.spacing.s2,
              children: [
                Wrap(
                  spacing: theme.spacing.s2,
                  runSpacing: theme.spacing.s2,
                  crossAxisAlignment: .center,
                  children: [
                    SizedBox(
                      width: shortWidth * 1.5,
                      child: DocumentTextField(
                        value: name,
                        label: l10n.patternParameterName,
                        onChanged: (renamed) => onChanged(
                          _renamed(parameters, from: name, to: renamed.trim()),
                        ),
                      ),
                    ),
                    for (final key in parameterKeys(parameter))
                      SizedBox(
                        width: key == choicesKey ? shortWidth * 3 : shortWidth,
                        child: DocumentTextField(
                          value: parameterText(parameter, key),
                          label: key,
                          isWrong: problemsUnder(
                            problems,
                            parameterPath(name, key),
                          ).isNotEmpty,
                          onChanged: (text) => onChanged(
                            parameters.add(
                              name,
                              withParameterText(parameter, key, text),
                            ),
                          ),
                        ),
                      ),
                    IconButton(
                      tooltip: l10n.editorRemoveParameter(name),
                      onPressed: () => onChanged(parameters.remove(name)),
                      icon: const Icon(Icons.close),
                    ),
                  ],
                ),
                for (final key in parameterKeys(parameter))
                  for (final problem in problemsUnder(
                    problems,
                    parameterPath(name, key),
                  ))
                    Text(
                      l10n.editorFieldProblem(key, problem.message),
                      style: theme.textStyles.hint(
                        color: theme.colors.destructive,
                      ),
                    ),
                DocumentTextField(
                  value: parameterText(parameter, docKey),
                  label: l10n.patternParameterDoc,
                  error:
                      exactProblemText(problems, parameterPath(name)) ??
                      problemText(problems, parameterPath(name, docKey)),
                  onChanged: (text) => onChanged(
                    parameters.add(
                      name,
                      withParameterText(parameter, docKey, text),
                    ),
                  ),
                ),
              ],
            ),
          ),
        Align(
          alignment: .centerLeft,
          child: TextButton.icon(
            onPressed: () =>
                onChanged(parameters.add(_freeName(parameters), newParameter)),
            icon: const Icon(Icons.add),
            label: Text(l10n.editorAddParameter),
          ),
        ),
      ],
    );
  }
}

IMap<String, ParameterDocument> _renamed(
  IMap<String, ParameterDocument> parameters, {
  required String from,
  required String to,
}) {
  if (to.isEmpty || parameters.containsKey(to)) return parameters;

  return {
    for (final MapEntry(:key, :value) in parameters.entries)
      key == from ? to : key: value,
  }.lock;
}

String _freeName(IMap<String, ParameterDocument> parameters) =>
    Iterable.generate(
      parameters.length + 1,
      (index) => 'parameter_${index + 1}',
    ).firstWhere(
      (name) => !parameters.containsKey(name),
      orElse: () => 'parameter',
    );
