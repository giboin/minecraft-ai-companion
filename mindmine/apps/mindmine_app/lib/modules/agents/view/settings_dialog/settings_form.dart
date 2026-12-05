import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/setting_field.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _fieldMaxWidth = 420.0;
const _fieldHeight = 64.0;

class SettingsForm extends StatelessWidget {
  const SettingsForm({
    required this.specs,
    required this.inputs,
    required this.onInputChanged,
    super.key,
  });

  final IList<SettingSpec> specs;
  final IMap<String, SettingInput> inputs;
  final void Function(String settingKey, SettingInput input) onInputChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return GridView.builder(
      gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(
        maxCrossAxisExtent: _fieldMaxWidth,
        mainAxisExtent: MediaQuery.textScalerOf(context).scale(_fieldHeight),
        crossAxisSpacing: theme.spacing.s2,
        mainAxisSpacing: theme.spacing.s2,
      ),
      itemCount: specs.length,
      itemBuilder: (_, index) {
        final spec = specs[index];

        return SettingField(
          key: ValueKey(spec.key),
          spec: spec,
          input: inputs[spec.key] ?? .empty,
          onChanged: (input) => onInputChanged(spec.key, input),
        );
      },
    );
  }
}
