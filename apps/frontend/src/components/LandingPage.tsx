import React, { useEffect, useState, useRef } from 'react';
import { Rocket } from 'lucide-react';
import { SignalWaveBackground } from './SignalWaveBackground';

interface LandingPageProps {
	onNavigateToTrade: () => void;
	onNavigateToMarkets?: () => void;
	onOpenSignIn: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
	onNavigateToTrade,
	onNavigateToMarkets,
	onOpenSignIn,
}) => {
	const [menuOpen, setMenuOpen] = useState(false);
	const [launching, setLaunching] = useState(false);
	const launchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const openSignInTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const rocketRefs = useRef<(SVGSVGElement | null)[]>([]);
	const [statValues, setStatValues] = useState({
		stat1: '< 0ms',
		stat2: '$0.0B',
		stat3: '* 0x',
		stat4: '#0M',
	});
	const statsRef = useRef<HTMLElement>(null);
	const animatedRef = useRef(false);

	useEffect(
		() => () => {
			if (launchTimer.current) clearTimeout(launchTimer.current);
			if (openSignInTimer.current) clearTimeout(openSignInTimer.current);
		},
		[],
	);

	const launchApp = () => {
		if (launching) return;
		setTimeout(() => {
			setLaunching(true);
		}, 300);

		const reduceMotion = window.matchMedia(
			'(prefers-reduced-motion: reduce)',
		).matches;
		const rockets = rocketRefs.current.filter(
			(rocket): rocket is SVGSVGElement => rocket !== null,
		);
		if (!reduceMotion) {
			rockets.forEach((rocket) => {
				rocket.animate(
					[
						{
							transform: 'translate(0px, 0px) rotate(45deg) scale(1)',
							opacity: 1,
							offset: 0,
						},
						{
							transform: 'translate(7px, -1px) rotate(30deg) scale(1)',
							opacity: 1,
							offset: 0.42,
						},
						{
							transform: 'translate(36px, 0px) rotate(-10deg) scale(0.75)',
							opacity: 1,
							offset: 0.7,
						},
						{
							transform: 'translate(154px, -52px) rotate(-32deg) scale(1.2)',
							opacity: 0,
							offset: 1,
						},
					],
					{
						duration: 600,
						easing: 'cubic-bezier(0.45, -0.25, 0.8, 0.4)',
						fill: 'forwards',
					},
				);
			});
		}

		openSignInTimer.current = setTimeout(onOpenSignIn, reduceMotion ? 0 : 1200);

		if (launchTimer.current) clearTimeout(launchTimer.current);
		launchTimer.current = setTimeout(() => {
			setLaunching(false);
			rocketRefs.current.forEach((rocket) =>
				rocket?.getAnimations().forEach((animation) => animation.cancel()),
			);
		}, 1600);
	};

	// Close mobile menu on Escape key or resize > 720
	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') setMenuOpen(false);
		};
		const handleResize = () => {
			if (window.innerWidth > 720) setMenuOpen(false);
		};
		window.addEventListener('keydown', handleKeyDown);
		window.addEventListener('resize', handleResize);
		return () => {
			window.removeEventListener('keydown', handleKeyDown);
			window.removeEventListener('resize', handleResize);
		};
	}, []);

	// Count-up stats observer
	useEffect(() => {
		const prefersReducedMotion = window.matchMedia(
			'(prefers-reduced-motion: reduce)',
		).matches;

		if (prefersReducedMotion) {
			setStatValues({
				stat1: '< 15ms',
				stat2: '$48.5B',
				stat3: '* 50x',
				stat4: '#850M',
			});
			return;
		}

		const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

		const animateNumber = (
			prefix: string,
			target: number,
			decimals: number,
			suffix: string,
			duration: number,
			startOffset: number,
			updater: (val: string) => void,
		) => {
			setTimeout(() => {
				let startTime: number | null = null;
				const step = (currentTime: number) => {
					if (!startTime) startTime = currentTime;
					const elapsed = currentTime - startTime;
					const progress = Math.min(elapsed / duration, 1);
					const currentVal = target * easeOutCubic(progress);
					updater(prefix + currentVal.toFixed(decimals) + suffix);

					if (progress < 1) {
						requestAnimationFrame(step);
					} else {
						updater(prefix + target.toFixed(decimals) + suffix);
					}
				};
				requestAnimationFrame(step);
			}, startOffset);
		};

		const runCountUp = () => {
			if (animatedRef.current) return;
			animatedRef.current = true;

			// 1. < 15 ms
			animateNumber('', 15, 0, 'ms', 1500, 480, (v) =>
				setStatValues((prev) => ({ ...prev, stat1: v })),
			);
			// 2. $ 48.5 B
			animateNumber('$', 48.5, 1, 'B', 1580, 570, (v) =>
				setStatValues((prev) => ({ ...prev, stat2: v })),
			);
			// 3. * 50 x
			animateNumber('', 50, 0, 'x', 1660, 660, (v) =>
				setStatValues((prev) => ({ ...prev, stat3: v })),
			);
			// 4. # 850 M
			animateNumber('', 850, 0, 'M', 1740, 750, (v) =>
				setStatValues((prev) => ({ ...prev, stat4: v })),
			);
		};

		if (statsRef.current && 'IntersectionObserver' in window) {
			const observer = new IntersectionObserver(
				(entries) => {
					entries.forEach((entry) => {
						if (entry.isIntersecting) {
							runCountUp();
							observer.disconnect();
						}
					});
				},
				{ threshold: 0.25 },
			);
			observer.observe(statsRef.current);
			return () => observer.disconnect();
		} else {
			runCountUp();
		}
	}, []);

	return (
		<div id="landing-shell" className="relative w-full h-full min-h-screen overflow-hidden bg-black">
			<SignalWaveBackground />

			{/* Main Single-Viewport Page Composition */}
			<div className="page" id="landing-page">
				{/* 1) Header */}
				<header className="header">
					<button
						onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
						className="logo-btn"
						aria-label="Home"
					>
						<img
							src="/assets/logo.webp"
							alt=""
							width={52}
							height={52}
							className="logo-img"
						/>
					</button>

					<nav className="nav-pill" aria-label="Main Navigation">
						<button
							className="nav-link active"
							type="button"
							onClick={onNavigateToTrade}
						>
							Trade
						</button>
						<button
							className="nav-link"
							type="button"
							onClick={onNavigateToMarkets || onNavigateToTrade}
						>
							Markets
						</button>
						<button
							className="nav-link"
							type="button"
							onClick={onNavigateToTrade}
						>
							Perpetuals
						</button>
						<button
							className="nav-link"
							type="button"
							onClick={onNavigateToTrade}
						>
							Vaults
						</button>
					</nav>

					<button
						type="button"
						className="sign-in-btn"
						onClick={launchApp}
						aria-disabled={launching || undefined}
					>
						<Rocket
							ref={(node) => {
								rocketRefs.current[0] = node;
							}}
							rotate={'-10'}
							className={`rotate-45 launch-rocket ${launching ? 'is-flying' : ''}`}
							aria-hidden="true"
						/>
						<span className={`launch-label ${launching ? 'is-hidden' : ''}`}>
							Launch App
						</span>
						<span
							className={`launch-label launch-confirmation ${launching ? 'is-visible' : ''}`}
							aria-live="polite"
						>
							Launched
						</span>
					</button>

					<button
						type="button"
						className="burger-btn"
						aria-expanded={menuOpen}
						aria-label="Toggle navigation menu"
						onClick={() => setMenuOpen(!menuOpen)}
					>
						<span className="burger-bar"></span>
						<span className="burger-bar"></span>
						<span className="burger-bar"></span>
					</button>
				</header>

				{/* 2) Hero */}
				<main className="hero">
					{/* Trust Row */}
					<div
						className="trust-row anim"
						style={{ '--d': '0.05s' } as React.CSSProperties}
					>
						<div className="avatar-ring">
							<div className="avatar-inner">
								<i className="fa-brands fa-bitcoin"></i>
							</div>
						</div>
						<div className="avatar-ring">
							<div className="avatar-inner">
								<i className="fa-brands fa-ethereum"></i>
							</div>
						</div>
						<div className="avatar-ring">
							<div className="avatar-inner">
								<i className="fa-solid fa-bolt"></i>
							</div>
						</div>
						<div className="trust-pill">
							<span>Trusted by 100,000+ Traders</span>
						</div>
					</div>

					{/* Headline */}
					<h1 className="headline anim">
						<span
							className="headline-line"
							style={{ '--line-delay': '0.12s' } as React.CSSProperties}
						>
							Perpetuals
						</span>
						<span
							className="headline-line"
							style={{ '--line-delay': '0.3s' } as React.CSSProperties}
						>
							Designed To Evolve
						</span>
					</h1>

					{/* Subhead */}
					<p
						className="subhead anim"
						style={{ '--d': '0.28s' } as React.CSSProperties}
					>
						Trade perpetual contracts with sub-millisecond execution, up to 50x
						leverage, and deep on-chain liquidity. Engineered on high-throughput
						CLOB architecture.
					</p>

					{/* CTA */}
					<button
						type="button"
						onClick={onNavigateToTrade}
						className="cta-btn anim"
						style={{ '--d': '0.4s' } as React.CSSProperties}
					>
						Start Trading
					</button>
				</main>

				{/* 3) Stats Footer */}
				<footer className="stats" ref={statsRef}>
					<div
						className="stat-item anim"
						style={{ '--d': '0.5s' } as React.CSSProperties}
					>
						<div className="stat-row">
							<span className="stat-icon">&lt;</span>
							<span className="stat-value">{statValues.stat1}</span>
						</div>
						<span className="stat-label">Matching Latency</span>
					</div>

					<div
						className="stat-item anim"
						style={{ '--d': '0.58s' } as React.CSSProperties}
					>
						<div className="stat-row">
							<span className="stat-icon">$</span>
							<span className="stat-value">{statValues.stat2}</span>
						</div>
						<span className="stat-label">Cumulative Volume</span>
					</div>

					<div
						className="stat-item anim"
						style={{ '--d': '0.66s' } as React.CSSProperties}
					>
						<div className="stat-row">
							<span className="stat-icon">*</span>
							<span className="stat-value">{statValues.stat3}</span>
						</div>
						<span className="stat-label">Max Cross Leverage</span>
					</div>

					<div
						className="stat-item anim"
						style={{ '--d': '0.74s' } as React.CSSProperties}
					>
						<div className="stat-row">
							<span className="stat-icon">#</span>
							<span className="stat-value">{statValues.stat4}</span>
						</div>
						<span className="stat-label">Open Interest</span>
					</div>
				</footer>
			</div>

			{/* Mobile Overlay & Sheet Menu */}
			<div
				className={`mobile-overlay ${menuOpen ? 'open' : ''}`}
				hidden={!menuOpen}
				onClick={() => setMenuOpen(false)}
			></div>
			<div
				className={`mobile-menu ${menuOpen ? 'open' : ''}`}
				hidden={!menuOpen}
			>
				<button
					className="mobile-link active"
					style={{ '--link-d': '0.05s' } as React.CSSProperties}
					onClick={() => {
						setMenuOpen(false);
						onNavigateToTrade();
					}}
				>
					Trade
				</button>
				<button
					className="mobile-link"
					style={{ '--link-d': '0.1s' } as React.CSSProperties}
					onClick={() => {
						setMenuOpen(false);
						if (onNavigateToMarkets) onNavigateToMarkets();
						else onNavigateToTrade();
					}}
				>
					Markets
				</button>
				<button
					className="mobile-link"
					style={{ '--link-d': '0.15s' } as React.CSSProperties}
					onClick={() => {
						setMenuOpen(false);
						onNavigateToTrade();
					}}
				>
					Perpetuals
				</button>
				<button
					className="mobile-link"
					style={{ '--link-d': '0.2s' } as React.CSSProperties}
					onClick={() => {
						setMenuOpen(false);
						onNavigateToTrade();
					}}
				>
					Vaults
				</button>
				<button
					className="mobile-sign-in"
					onClick={() => {
						setMenuOpen(false);
						launchApp();
					}}
					aria-disabled={launching || undefined}
				>
					<span className={`launch-label ${launching ? 'is-hidden' : ''}`}>
						Launch App
					</span>
					<span
						className={`launch-label launch-confirmation ${launching ? 'is-visible' : ''}`}
						aria-live="polite"
					>
						Launched
					</span>
					<Rocket
						ref={(node) => {
							rocketRefs.current[1] = node;
						}}
						className={`launch-rocket ${launching ? 'is-flying' : ''}`}
						aria-hidden="true"
					/>
				</button>
			</div>
		</div>
	);
};
