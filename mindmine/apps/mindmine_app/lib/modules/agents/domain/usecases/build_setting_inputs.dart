import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';

IMap<String, SettingInput> buildSettingInputs(
  IList<SettingSpec> specs,
  Map<String, dynamic> settings,
) {
  return IMap.fromEntries(
    specs.map(
      (spec) => MapEntry(
        spec.key,
        _buildSettingInput(spec.type, settings[spec.key] ?? spec.defaultValue),
      ),
    ),
  );
}

SettingInput _buildSettingInput(SettingType type, Object? value) {
  return switch ((type, value)) {
    (.boolean, _) => .boolean(isEnabled: value == true),
    (_, null) => .empty,
    (_, final String text) => .text(text),
    (_, final num number) => .text('$number'),
    _ => .text(jsonEncode(value)),
  };
}
