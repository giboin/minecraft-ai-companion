import 'package:flutter/widgets.dart';
import 'package:go_router/go_router.dart';
import 'package:mindmine/app/navigation/routes.dart';

class DoubleTapOpenCheatcodes extends StatelessWidget {
  const DoubleTapOpenCheatcodes({required this.child, super.key});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: .opaque,
      onDoubleTap: () => context.go(Routes.cheatCodes.location),
      child: child,
    );
  }
}
