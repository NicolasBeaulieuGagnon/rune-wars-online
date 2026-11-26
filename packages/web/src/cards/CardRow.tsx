const SAMPLE_CARDS = [
  { name: "Ember Sigil", cost: 2, text: "Strike text arrives with combat." },
  { name: "Ward Rune", cost: 1, text: "Guard text arrives with combat." },
  { name: "March", cost: 1, text: "Movement text arrives with combat." },
  { name: "Omen", cost: 3, text: "Draw text arrives with combat." },
];

export function CardRow() {
  return (
    <section className="cards" aria-label="Card hand">
      {SAMPLE_CARDS.map((card) => (
        <article key={card.name} className="card">
          <header>
            <h2>{card.name}</h2>
            <span>{card.cost}</span>
          </header>
          <p>{card.text}</p>
        </article>
      ))}
    </section>
  );
}
