import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/domain/usecases/preview_name.dart';

IMap<String, IList<String>> blockStates(
  PatternNames names,
  String block,
  IMap<String, String> args,
) => names.states[previewName(block, args)] ?? const IMap.empty();
