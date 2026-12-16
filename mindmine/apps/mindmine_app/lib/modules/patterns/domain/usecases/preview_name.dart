import 'package:fast_immutable_collections/fast_immutable_collections.dart';

const _parameterMark = '=';
const _none = '';
final _braced = RegExp(r'\{([a-z][a-z0-9_]*)\}');

// ignore: mindmine_lints/avoid_comments, a workaround
// A block as the preview builds it: "{wood}_planks" or "=wood" with the
// values of the preview. A name it cannot fill stays as written.
String previewName(String written, IMap<String, String> args) =>
    switch (written.startsWith(_parameterMark)) {
      true => args[written.substring(_parameterMark.length)] ?? written,
      false => written.replaceAllMapped(
        _braced,
        (match) => args[match.group(1) ?? _none] ?? match.group(0) ?? _none,
      ),
    };
