import 'package:flutter/widgets.dart';

class AppLogo extends StatelessWidget {
  const AppLogo({required this.size, super.key});

  final double size;

  @override
  Widget build(BuildContext context) {
    return Image.asset(
      'assets/app_logo.png',
      package: 'mindmine_theme',
      width: size,
      height: size,
      excludeFromSemantics: true,
    );
  }
}
