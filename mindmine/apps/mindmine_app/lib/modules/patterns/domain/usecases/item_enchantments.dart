import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';

IList<String> enchantmentsFor(PatternNames names, String item) =>
    names.enchantments[item] ??
    names.enchantments.values
        .expand((enchantments) => enchantments)
        .toISet()
        .toIList()
        .sort();
