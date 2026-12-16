import 'package:flutter/material.dart';

const _openDuration = Duration(milliseconds: 450);
const _closeDuration = Duration(milliseconds: 400);
const _leaving = Interval(0, 0.4, curve: Curves.easeOut);
const _coming = Interval(0.3, 1, curve: Curves.easeOut);

class PlacePage extends Page<void> {
  const PlacePage({
    required this.child,
    required this.isFadingIn,
    required this.isAnimated,
    required super.key,
  });

  final Widget child;
  final bool isFadingIn;
  final bool isAnimated;

  @override
  Route<void> createRoute(BuildContext context) => _PlaceRoute(this);
}

// ignore: mindmine_lints/avoid_comments, a workaround
// The route reads its page at each build: a page with the same key and a new
// child (a pattern saved under another owner) updates the route in place.
class _PlaceRoute extends PageRoute<void> {
  _PlaceRoute(PlacePage page) : super(settings: page);

  PlacePage get _page => settings as PlacePage;

  @override
  Color? get barrierColor => null;

  @override
  String? get barrierLabel => null;

  @override
  bool get maintainState => true;

  @override
  Duration get transitionDuration => _page.isAnimated ? _openDuration : .zero;

  @override
  Duration get reverseTransitionDuration =>
      _page.isAnimated ? _closeDuration : .zero;

  @override
  Widget buildPage(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
  ) => _page.child;

  @override
  Widget buildTransitions(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) => FadeTransition(
    opacity: Tween<double>(
      begin: 1,
      end: 0,
    ).animate(CurvedAnimation(parent: secondaryAnimation, curve: _leaving)),
    child: _page.isFadingIn
        ? FadeTransition(
            opacity: CurvedAnimation(parent: animation, curve: _coming),
            child: child,
          )
        : child,
  );
}
