import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/menu_toggle.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/argument_input.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _valueWidth = 200.0;

class ExampleValuesField extends StatelessWidget {
  const ExampleValuesField({
    required this.document,
    required this.error,
    required this.onChanged,
    super.key,
  });

  final PatternDocument document;
  final String? error;
  final ValueChanged<PatternDocument> onChanged;

  void _set(IMap<String, Object?> arguments) =>
      onChanged(withExampleArguments(document, arguments));

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final parameters = parametersOf(document);
    final arguments = exampleArgumentsOf(document);
    final missing = parameters.keys.where(
      (name) => !arguments.containsKey(name),
    );

    return Column(
      crossAxisAlignment: .start,
      spacing: theme.spacing.s2,
      children: [
        Text(l10n.editorExampleValues, style: theme.textStyles.label()),
        Wrap(
          spacing: theme.spacing.s3,
          runSpacing: theme.spacing.s2,
          crossAxisAlignment: .center,
          children: [
            for (final MapEntry(key: name, :value) in arguments.entries)
              Row(
                mainAxisSize: .min,
                children: [
                  SizedBox(
                    width: MediaQuery.textScalerOf(context).scale(_valueWidth),
                    child: switch (adaptParameter(
                      name,
                      parameters[name]?.unlock,
                    )) {
                      final parameter? => ArgumentInput(
                        parameter: parameter,
                        value: valueText(value),
                        onChanged: (changed) => _set(
                          changed == null
                              ? arguments.remove(name)
                              : arguments.add(name, changed),
                        ),
                      ),
                      null => DocumentTextField(
                        value: valueText(value),
                        label: name,
                        onChanged: (text) => _set(arguments.add(name, text)),
                      ),
                    },
                  ),
                  IconButton(
                    tooltip: l10n.editorRemove(name),
                    onPressed: () => _set(arguments.remove(name)),
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
            if (missing.isNotEmpty)
              MenuAnchor(
                menuChildren: [
                  for (final name in missing)
                    MenuItemButton(
                      onPressed: () => _set(
                        arguments.add(
                          name,
                          firstValueOf(parameters[name] ?? const IMap.empty()),
                        ),
                      ),
                      child: Text(name, style: theme.textStyles.data()),
                    ),
                ],
                builder: (context, menu, _) => IconButton(
                  tooltip: l10n.editorAddExampleValue,
                  onPressed: menu.toggle,
                  icon: const Icon(Icons.add),
                ),
              ),
          ],
        ),
        if (error case final error?)
          Text(
            error,
            style: theme.textStyles.hint(color: theme.colors.destructive),
          ),
      ],
    );
  }
}
