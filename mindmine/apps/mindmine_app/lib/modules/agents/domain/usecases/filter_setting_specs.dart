import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';

IList<SettingSpec> filterSettingSpecs(IList<SettingSpec> specs, String query) {
  final words = query.toLowerCase().split(' ').where((word) => word.isNotEmpty);

  return specs
      .where(
        (spec) => words.every(
          (word) =>
              spec.key.toLowerCase().contains(word) ||
              spec.label.toLowerCase().contains(word) ||
              spec.description.toLowerCase().contains(word),
        ),
      )
      .toIList();
}
