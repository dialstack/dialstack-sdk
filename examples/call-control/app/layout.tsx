import './globals.css';

export const metadata = {
  title: 'DialStack call control example',
  description: "Follow an account's calls in progress and act on them from your server.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
