require("dotenv").config();

const express = require("express");
const passport = require("passport");
const session = require("express-session");
const GoogleStrategy = require("passport-google-oauth20").Strategy;
const connectDB = require("./config/db");
const User = require("./models/userModel");
const cors = require("cors");
const axios = require("axios");
const { translate } = require("@vitalets/google-translate-api");

const app = express();
const vocabularyRoutes = require('./routes/vocabulary');

// Connect to MongoDB
connectDB();

app.use(
  cors({
    origin: "http://localhost:3000", // frontend URL
    credentials: true,
  })
);

app.use(express.json());
app.use(
  session({
    secret: process.env.SESSION_SECRET || "your-secret-key",
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: false, // Set to true if using HTTPS
      httpOnly: true,
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
  })
);

app.use(passport.initialize());
app.use(passport.session());


// Google OAuth Strategy
passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: "http://localhost:5000/auth/google/callback",
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        let user = await User.findOne({ email });

        if (!user) {
          user = await User.create({
            googleId: profile.id,
            name: profile.displayName,
            email: profile.emails[0].value,
            photo: profile.photos?.[0]?.value || "",
            loginMethod: "google",
          });
        } else {
          // 🔗 Existing user → just link Google account
          if (!user.googleId) {
            user.googleId = profile.id;
            user.loginMethod = "google";
            await user.save();
          }
        }

        return done(null, user);
      } catch (err) {
        return done(err, null);
      }
    }
  )
);

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try {
    const user = await User.findById(id);
    done(null, user);
  } catch (err) {
    done(err, null);
  }
});

// Authentication Routes

// Manual Login Route

app.post("/api/auth/login", async (req, res) => {
  try {
    const { name, email } = req.body;

    if (!name || !email) {
      return res.status(400).json({ error: "Name and email are required" });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: "Invalid email format" });
    }

    let user = await User.findOne({ email });

    if (!user) {
      // ✅ Create new manual user
      user = await User.create({
        name,
        email,
        loginMethod: "manual",
      });
    } else {
      // ✅ Fix legacy users + update name
      user.name = name;

      if (!user.loginMethod) {
        user.loginMethod = "manual";
      }

      await user.save();
    }

    // ✅ Log the user in (passport session)
    req.login(user, (err) => {
      if (err) {
        return res.status(500).json({ error: "Failed to login" });
      }

      res.json({
        success: true,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          photo: user.photo || "",
          level: user.level || undefined,
          assessmentComplete: user.assessmentComplete || false,
        },
      });
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Server error during login" });
  }
});


// Google OAuth Routes
app.get(
  "/auth/google",
  passport.authenticate("google", { scope: ["profile", "email"] })
);

app.get(
  "/auth/google/callback",
  passport.authenticate("google", { failureRedirect: "http://localhost:3000" }),
  (req, res) => {
    // Successful authentication, redirect to frontend
    res.redirect("http://localhost:3000/auth/callback");
  }
);

// Get current user
app.get("/api/auth/me", (req, res) => {
  if (!req.user) {
    return res.status(401).json({ user: null });
  }

  res.json({
    user: {
      id: req.user._id,
      name: req.user.name,
      email: req.user.email,
      photo: req.user.photo || "",
      level: req.user.level || undefined,
      assessmentComplete: req.user.assessmentComplete || false,
    },
  });
});

// Logout
app.post("/api/auth/logout", (req, res) => {
  req.logout((err) => {
    if (err) {
      return res.status(500).json({ error: "Failed to logout" });
    }
    req.session.destroy();
    res.json({ success: true });
  });
});


const requireAuth = require('./middleware/auth');
app.use('/api', requireAuth);

app.use('/api/vocabulary', vocabularyRoutes);

// User Update Routes

// Update user level
app.put("/api/user/level", async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    const { level } = req.body;

    if (!level || !["beginner", "intermediate", "advanced"].includes(level)) {
      return res.status(400).json({ error: "Invalid level" });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    user.level = level;
    await user.save();

    res.json({
      success: true,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        photo: user.photo || "",
        level: user.level,
        assessmentComplete: user.assessmentComplete || false,
      },
    });
  } catch (error) {
    console.error("Update level error:", error);
    res.status(500).json({ error: "Server error updating level" });
  }
});

// Update assessment completion
app.put("/api/user/assessment", async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    const { assessmentComplete } = req.body;

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    user.assessmentComplete = assessmentComplete;
    await user.save();

    res.json({
      success: true,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        photo: user.photo || "",
        level: user.level,
        assessmentComplete: user.assessmentComplete,
      },
    });
  } catch (error) {
    console.error("Update assessment error:", error);
    res.status(500).json({ error: "Server error updating assessment" });
  }
});

// Health check
app.get("/", (req, res) => {
  res.send("English Tutorial Bot API is running");
});

app.post("/api/llm/chat", async (req, res) => {
  const { message } = req.body;

  if (!message || typeof message !== "string") {
    return res.status(200).json({
      reply: "Please type a message so I can help 🙂",
    });
  }

  const sessionId =
    req.user?._id?.toString() || req.sessionID || "guest";

  try {
    const response = await axios.post(
      "http://127.0.0.1:8000/chat",   // ✅ IPv4 FIX
      {
        message,
        session_id: sessionId,
      },
      { timeout: 15000 }
    );

    return res.status(200).json({
      reply: response.data?.reply || "Please try again 🙂",
    });
  } catch (err) {
    console.error("LLM ERROR:", err.response?.data || err.message);
    return res.status(200).json({
      reply: "I’m having a little trouble right now, please try again 😊",
    });
  }
});

// Word of the Day + Hindi Translation
app.get("/api/word-of-the-day", async (req, res) => {
  try {
   
    const apiRes = await axios.get("https://wordoftheday.freeapi.me/");
    const data = apiRes.data;

 
    const hindiMeaningResult = await translate(data.meaning, {
      to: "hi",
    });

  
    let hindiExampleText = "";
    if (data.example) {
      const hindiExampleResult = await translate(data.example, {
        to: "hi",
      });
      hindiExampleText = hindiExampleResult.text;
    }

   
    res.json({
      word: data.word,
      pronunciation: "",
      meaning: data.meaning,
      hindiMeaning: hindiMeaningResult.text,
      partOfSpeech: data.partOfSpeech,
      example: data.example || "",
      hindiExample: hindiExampleText,
      synonyms: [],
      date: data.date,
    });
  } catch (error) {
    console.error("Word of the Day error:", error.message || error);
    res.status(500).json({ error: "Failed to fetch Word of the Day" });
  }
});



const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});