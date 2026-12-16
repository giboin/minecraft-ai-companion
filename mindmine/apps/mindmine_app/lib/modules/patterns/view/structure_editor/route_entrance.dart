import 'package:flutter/material.dart';

const _span = 0.4;
const _shift = Offset(0, -0.03);

class RouteEntrance extends StatelessWidget {
  const RouteEntrance({required this.begin, required this.child, super.key});

  final double begin;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final animation = ModalRoute.of(context)?.animation;
    if (animation == null) return child;
    final shown = animation.drive(
      CurveTween(
        curve: Interval(
          begin,
          (begin + _span).clamp(begin, 1),
          curve: Curves.easeOut,
        ),
      ),
    );

    return FadeTransition(
      opacity: shown,
      child: SlideTransition(
        position: shown.drive(Tween(begin: _shift, end: Offset.zero)),
        child: child,
      ),
    );
  }
}
