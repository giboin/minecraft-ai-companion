import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

const _macTitleBarHeight = 28.0;

class TitleBarInset extends StatelessWidget {
  const TitleBarInset({required this.child, super.key});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Padding(
      // ignore: mindmine_lints/avoid_comments, a workaround
      // On macOS the content goes under the transparent title bar, which
      // keeps the pointer: nothing to tap goes in this band.
      padding: .only(
        top: defaultTargetPlatform == .macOS ? _macTitleBarHeight : 0,
      ),
      child: child,
    );
  }
}
