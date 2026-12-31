"use client";

import { Phone, Mail, MapPin, Clock, MessageCircle, Send } from "lucide-react";

export default function ContactPage() {
  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="bg-charcoal-900 text-white py-14">
        <div className="mgk-container text-center">
          <h1
            className="text-3xl md:text-4xl font-bold mb-2"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Get in Touch
          </h1>
          <p className="text-charcoal-400">
            We&apos;d love to hear from you. Reach out with any questions or feedback.
          </p>
        </div>
      </div>

      <div className="mgk-container py-12 md:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-10">
          {/* Contact Info */}
          <div className="lg:col-span-2 space-y-6">
            <div>
              <h2
                className="text-xl font-bold text-charcoal-900 mb-6"
                style={{ fontFamily: "var(--font-heading)" }}
              >
                Contact Information
              </h2>
            </div>

            {[
              {
                icon: Phone,
                title: "Phone",
                content: "8341529341",
                href: "tel:8341529341",
                sub: "Mon–Sat, 9 AM – 8 PM",
              },
              {
                icon: Mail,
                title: "Email",
                content: "mgkgoldcovering.help@gmail.com",
                href: "mailto:mgkgoldcovering.help@gmail.com",
                sub: "We reply within 24 hours",
              },
              {
                icon: MessageCircle,
                title: "WhatsApp",
                content: "Chat with us",
                href: "https://wa.me/918341529341",
                sub: "Quick responses during business hours",
              },
              {
                icon: MapPin,
                title: "Address",
                content: "MGK Gold Covering, India",
                sub: "Visit our store",
              },
              {
                icon: Clock,
                title: "Business Hours",
                content: "Mon – Sat: 9:00 AM – 8:00 PM",
                sub: "Sunday: Closed",
              },
            ].map((item) => (
              <div
                key={item.title}
                className="flex gap-4 p-4 rounded-xl bg-white border border-charcoal-100 hover:border-gold-200 transition-colors"
              >
                <div className="w-10 h-10 rounded-lg bg-gold-50 flex items-center justify-center flex-shrink-0">
                  <item.icon className="w-5 h-5 text-gold-600" />
                </div>
                <div>
                  <p
                    className="text-sm font-semibold text-charcoal-800"
                    style={{ fontFamily: "var(--font-heading)" }}
                  >
                    {item.title}
                  </p>
                  {item.href ? (
                    <a
                      href={item.href}
                      className="text-sm text-gold-600 hover:text-gold-700 transition-colors"
                    >
                      {item.content}
                    </a>
                  ) : (
                    <p className="text-sm text-charcoal-600">{item.content}</p>
                  )}
                  {item.sub && (
                    <p className="text-xs text-charcoal-400 mt-0.5">{item.sub}</p>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Contact Form */}
          <div className="lg:col-span-3">
            <div className="bg-white rounded-2xl border border-charcoal-100 p-6 md:p-8">
              <h2
                className="text-xl font-bold text-charcoal-900 mb-6"
                style={{ fontFamily: "var(--font-heading)" }}
              >
                Send Us a Message
              </h2>

              <form className="space-y-5" onSubmit={(e) => e.preventDefault()}>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div>
                    <label className="mgk-label" htmlFor="contact-name">
                      Your Name
                    </label>
                    <input
                      id="contact-name"
                      type="text"
                      className="mgk-input"
                      placeholder="Enter your name"
                      required
                    />
                  </div>
                  <div>
                    <label className="mgk-label" htmlFor="contact-email">
                      Email Address
                    </label>
                    <input
                      id="contact-email"
                      type="email"
                      className="mgk-input"
                      placeholder="you@example.com"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="mgk-label" htmlFor="contact-phone">
                    Phone Number
                  </label>
                  <input
                    id="contact-phone"
                    type="tel"
                    className="mgk-input"
                    placeholder="Your phone number"
                  />
                </div>

                <div>
                  <label className="mgk-label" htmlFor="contact-subject">
                    Subject
                  </label>
                  <select
                    id="contact-subject"
                    className="mgk-input"
                    defaultValue=""
                  >
                    <option value="" disabled>
                      Select a topic
                    </option>
                    <option value="order">Order Inquiry</option>
                    <option value="product">Product Question</option>
                    <option value="return">Returns & Refunds</option>
                    <option value="bulk">Bulk Order</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                <div>
                  <label className="mgk-label" htmlFor="contact-message">
                    Message
                  </label>
                  <textarea
                    id="contact-message"
                    rows={5}
                    className="mgk-input resize-none"
                    placeholder="Tell us how we can help..."
                    required
                  />
                </div>

                <button type="submit" className="mgk-btn mgk-btn-primary mgk-btn-lg mgk-shimmer">
                  <Send className="w-4 h-4" />
                  Send Message
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
